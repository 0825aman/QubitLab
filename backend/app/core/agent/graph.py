"""
LangGraph Stateful Agent Graph — Phase 4 & Phase 5.

Extends the provider-agnostic LangGraph `StateGraph` with:
  - Phase 5 proposal-staged write tools & version comparison (`ProposalStagingContext`)
  - Real-time chronological `AgentActivityEvent` emission + WebSocket push
  - Persisted `AgentExecution` source-explorer traceability records
  - Stripping of private `<think>` blocks & secrets from stored summaries/traces
  - Layer C checkpointing via `SqliteSaver` (`langgraph-checkpoint-sqlite==3.1.3`)
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Annotated, Any, Callable, Optional, TypedDict

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.tools import BaseTool
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.checkpoint.memory import MemorySaver
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.errors import GraphRecursionError
from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from app.api.ws import manager as ws_manager
from app.config import Settings, settings
from app.core.observability.metrics import metrics
from app.core.agent.context import ContextAssembler
from app.core.agent.gateway import GatewayInvocationResult, LLMGateway, redact_secrets
from app.core.agent.guardrails import (
    apply_output_guardrails,
    classify_approval_risk,
    inspect_user_input,
    redact_sensitive_data,
    sanitize_untrusted_context_field,
)
from app.core.agent.memory import ConversationMemory, make_thread_id
from app.core.agent.prompts import (
    build_system_prompt,
    sanitize_tool_output,
    strip_private_reasoning,
)
from app.core.agent.tools import ProposalStagingContext, create_agent_tools
from app.core.circuit.diff import compute_circuit_diff
from app.core.circuit.models import Circuit
from app.db import repositories as repo


class _TurnResetList(list):
    """Marker list instructing `_turn_messages_reducer` to reset turn messages."""


class _TurnResetInt(int):
    """Marker integer instructing `_turn_tokens_reducer` to reset turn tokens."""


def _turn_messages_reducer(
    existing: list[BaseMessage],
    update: list[BaseMessage],
) -> list[BaseMessage]:
    if isinstance(update, _TurnResetList):
        return list(update)
    return list(existing) + list(update)


def _turn_records_reducer(
    existing: list[dict[str, Any]],
    update: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    if isinstance(update, _TurnResetList):
        return list(update)
    return list(existing) + list(update)


def _turn_tokens_reducer(existing: int, update: int) -> int:
    if isinstance(update, _TurnResetInt):
        return int(update)
    return int(existing or 0) + int(update or 0)


class AgentGraphState(TypedDict):
    circuit_id: str
    user_message: str
    selected_qubit: Optional[str]
    selected_gate_id: Optional[str]
    circuit_version: int
    circuit_context_text: str
    history_messages: list[BaseMessage]
    turn_messages: Annotated[list[BaseMessage], _turn_messages_reducer]
    tool_call_count: int
    tool_records: Annotated[list[dict[str, Any]], _turn_records_reducer]
    tokens_used: Annotated[int, _turn_tokens_reducer]
    simulation_triggered: bool
    final_response: str


@dataclass
class ToolCallSummary:
    tool_name: str
    input_summary: str
    output_summary: str
    tool_input: Any = None
    tool_output: Any = None
    status: str = "success"
    duration_ms: Optional[int] = None


@dataclass
class AgentRunResult:
    thread_id: str
    circuit_id: str
    circuit_version: int
    response: str
    tool_calls: list[ToolCallSummary] = field(default_factory=list)
    tokens_used: int = 0
    provider: str = ""
    model: str = ""
    latency_ms: int = 0
    simulation_triggered: bool = False
    execution_id: Optional[str] = None
    reasoning_summary: Optional[str] = None
    pending_approvals: list[dict[str, Any]] = field(default_factory=list)
    activity_events: list[dict[str, Any]] = field(default_factory=list)


def _extract_tokens(ai_message: AIMessage) -> int:
    usage = getattr(ai_message, "usage_metadata", None)
    if isinstance(usage, dict):
        total = usage.get("total_tokens")
        if isinstance(total, int) and total >= 0:
            return total
        in_tok = usage.get("input_tokens") or 0
        out_tok = usage.get("output_tokens") or 0
        if in_tok or out_tok:
            return int(in_tok) + int(out_tok)

    resp_meta = getattr(ai_message, "response_metadata", None)
    if isinstance(resp_meta, dict):
        token_usage = resp_meta.get("token_usage") or resp_meta.get("usage") or {}
        if isinstance(token_usage, dict):
            total = token_usage.get("total_tokens")
            if isinstance(total, int) and total >= 0:
                return total
    return 0


def _extract_text_content(content: Any) -> str:
    if isinstance(content, str):
        return strip_private_reasoning(content)
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text", "")))
        return strip_private_reasoning("\n".join(p for p in parts if p))
    return strip_private_reasoning(str(content or ""))


def _summarize_tool_input(args: Any) -> str:
    if not isinstance(args, dict) or not args:
        return "{}"
    parts = [f"{k}={v}" for k, v in args.items()]
    joined = ", ".join(parts)
    return joined if len(joined) <= 160 else joined[:157] + "..."


def _summarize_tool_output(tool_name: str, raw_output: str) -> str:
    try:
        parsed = json.loads(raw_output)
    except (json.JSONDecodeError, TypeError):
        return raw_output[:180] + ("..." if len(raw_output) > 180 else "")

    if isinstance(parsed, dict):
        if "error" in parsed:
            return f"Error ({parsed['error']}): {parsed.get('message', '')}"
        if parsed.get("status") == "staged_for_approval":
            return f"Staged {parsed.get('action')}: {parsed.get('consequence', parsed.get('diff_summary', ''))}"
        if tool_name == "compare_circuits":
            return parsed.get("summary", "Circuit versions compared")
        if tool_name == "inspect_circuit":
            return (
                f"{parsed.get('num_qubits', '?')} qubits, "
                f"{parsed.get('num_gates', '?')} gates: "
                f"{', '.join(parsed.get('gate_sequence', [])) or 'none'}"
            )
        if tool_name == "get_circuit_version":
            return f"v{parsed.get('version')} ({parsed.get('name', '')})"
        if tool_name == "get_quantum_state":
            top = parsed.get("top_basis_states", [])
            top_str = ", ".join(
                f"{s.get('basis')}={s.get('percentage', 0):.1f}%" for s in top[:4]
            )
            return f"v{parsed.get('circuit_version')}: {top_str}; entangled={parsed.get('is_entangled')}"
        if tool_name in ("inspect_selected_qubit", "inspect_bloch_sphere"):
            return (
                f"{parsed.get('qubit_id')}: {parsed.get('state_label')}, "
                f"purity={parsed.get('purity')}"
            )
        if tool_name == "get_measurement_probabilities":
            states = parsed.get("basis_states", [])
            non_zero = [s for s in states if s.get("probability", 0) > 1e-6]
            return ", ".join(f"{s['label']}={s['percentage']}%" for s in non_zero[:4]) or "0 states"
        if tool_name == "validate_circuit":
            return (
                f"valid={parsed.get('is_valid')}, "
                f"errors={len(parsed.get('errors', []))}, warnings={len(parsed.get('warnings', []))}"
            )
        if tool_name == "simulate_circuit":
            return f"Simulated v{parsed.get('circuit_version')} successfully"
        if tool_name == "explain_gate_operation":
            return f"{parsed.get('gate_name', parsed.get('gate_type', 'gate'))}"
        if tool_name == "explain_simulation_result":
            return "; ".join(parsed.get("observations", [])) or "Simulation explanation facts retrieved"

    text = str(parsed)
    return text if len(text) <= 180 else text[:177] + "..."


ActivityCallback = Callable[..., Optional[dict[str, Any]]]


class QubitLabAgentGraph:
    """
    Compiles and runs the QubitLab LangGraph agent with live activity hooks
    and staged write-proposal tooling.
    """

    def __init__(
        self,
        db: Session,
        chat_model: BaseChatModel,
        *,
        app_settings: Optional[Settings] = None,
        tools: Optional[list[BaseTool]] = None,
        default_circuit_id: Optional[str] = None,
        proposal_stage: Optional[ProposalStagingContext] = None,
        activity_cb: Optional[ActivityCallback] = None,
        nodes_visited: Optional[list[str]] = None,
        validation_capture: Optional[dict[str, Any]] = None,
    ) -> None:
        self._db = db
        self._chat_model = chat_model
        self._settings = app_settings or settings
        self._proposal_stage = proposal_stage
        self._tools = (
            tools
            if tools is not None
            else create_agent_tools(
                db,
                default_circuit_id=default_circuit_id,
                proposal_stage=proposal_stage,
                app_settings=self._settings,
            )
            )
        )
        self._tool_map: dict[str, BaseTool] = {t.name: t for t in self._tools}
        self._assembler = ContextAssembler(db, token_budget=self._settings.agent_context_token_budget)
        self._memory = ConversationMemory(db, history_window=self._settings.agent_history_window)
        self._max_tool_calls = self._settings.agent_max_tool_calls
        self._model_with_tools = self._chat_model.bind_tools(self._tools)
        self._activity_cb = activity_cb
        self._nodes_visited = nodes_visited if nodes_visited is not None else []
        self._validation_capture = validation_capture if validation_capture is not None else {}

    def _emit(
        self,
        event_type: str,
        title: str,
        status: str,
        description: str,
        *,
        tool_name: Optional[str] = None,
        duration_ms: Optional[int] = None,
        circuit_version: Optional[int] = None,
        details: Optional[dict[str, Any]] = None,
    ) -> None:
        if self._activity_cb is not None:
            self._activity_cb(
                event_type=event_type,
                title=title,
                status=status,
                description=description,
                tool_name=tool_name,
                duration_ms=duration_ms,
                circuit_version=circuit_version,
                details=details,
            )

    def build_graph(self, checkpointer: Optional[BaseCheckpointSaver] = None):
        """Construct and compile the LangGraph StateGraph."""
        builder = StateGraph(AgentGraphState)

        builder.add_node("context_assembly", self._node_context_assembly)
        builder.add_node("reasoning", self._node_reasoning)
        builder.add_node("tools", self._node_execute_tools)
        builder.add_node("synthesize", self._node_synthesize_without_tools)

        builder.add_edge(START, "context_assembly")
        builder.add_edge("context_assembly", "reasoning")
        builder.add_conditional_edges(
            "reasoning",
            self._route_after_reasoning,
            {
                "tools": "tools",
                "synthesize": "synthesize",
                "end": END,
            },
        )
        builder.add_edge("tools", "reasoning")
        builder.add_edge("synthesize", END)

        return builder.compile(checkpointer=checkpointer)

    def _node_context_assembly(self, state: AgentGraphState) -> dict[str, Any]:
        self._nodes_visited.append("context_assembly")
        t0 = time.perf_counter()
        circuit_id = state["circuit_id"]
        ctx = self._assembler.assemble(
            circuit_id,
            selected_qubit=sanitize_untrusted_context_field(state.get("selected_qubit"), max_len=64),
            selected_gate_id=sanitize_untrusted_context_field(state.get("selected_gate_id"), max_len=64),
        )
        context_text = self._assembler.to_prompt_text(ctx)
        history = self._memory.to_langchain_messages(circuit_id)
        dur = int(round((time.perf_counter() - t0) * 1000))

        self._emit(
            "context_retrieved",
            "Circuit Context Retrieved",
            "completed",
            f"Loaded canonical circuit v{ctx.circuit_version} with {ctx.num_qubits} qubit(s) and {ctx.gate_count} gate(s).",
            duration_ms=dur,
            circuit_version=ctx.circuit_version,
            details={"num_qubits": ctx.num_qubits, "gate_count": ctx.gate_count, "history_turns": len(history)},
        )
        self._emit(
            "version_checked",
            "Circuit Version Verified",
            "completed",
            f"Locked planning context to circuit version v{ctx.circuit_version}.",
            circuit_version=ctx.circuit_version,
        )

        return {
            "circuit_version": ctx.circuit_version,
            "circuit_context_text": context_text,
            "history_messages": history,
            "turn_messages": _TurnResetList([HumanMessage(content=state["user_message"])]),
            "tool_call_count": 0,
            "tool_records": _TurnResetList([]),
            "tokens_used": _TurnResetInt(0),
            "simulation_triggered": False,
            "final_response": "",
        }

    def _node_reasoning(self, state: AgentGraphState) -> dict[str, Any]:
        self._nodes_visited.append("reasoning")
        circuit_id = state["circuit_id"]
        circuit_model = repo.get_circuit(self._db, circuit_id)
        circuit_version = state["circuit_version"]
        context_text = state["circuit_context_text"]
        if circuit_model is not None and circuit_model.version != circuit_version:
            ctx = self._assembler.assemble(
                circuit_id,
                selected_qubit=state.get("selected_qubit"),
                selected_gate_id=state.get("selected_gate_id"),
            )
            circuit_version = ctx.circuit_version
            context_text = self._assembler.to_prompt_text(ctx)
            self._emit(
                "version_checked",
                "Circuit Version Refreshed",
                "completed",
                f"Detected updated circuit version v{circuit_version}; refreshed context.",
                circuit_version=circuit_version,
            )

        self._emit(
            "planning_started",
            "Planning Started",
            "running",
            f"Evaluating user request against circuit v{circuit_version}.",
            circuit_version=circuit_version,
        )
        t0 = time.perf_counter()

        system_prompt = build_system_prompt(
            circuit_id=circuit_id,
            circuit_version=circuit_version,
            circuit_context=context_text,
        )
        prompt_messages: list[BaseMessage] = [
            SystemMessage(content=system_prompt),
            *state.get("history_messages", []),
            *state.get("turn_messages", []),
        ]

        if state.get("tool_call_count", 0) >= self._max_tool_calls:
            ai_msg = self._chat_model.invoke(prompt_messages)
        else:
            ai_msg = self._model_with_tools.invoke(prompt_messages)
        if not isinstance(ai_msg, AIMessage):
            ai_msg = AIMessage(content=_extract_text_content(ai_msg))

        dur = int(round((time.perf_counter() - t0) * 1000))
        tokens = _extract_tokens(ai_msg)
        tool_calls = getattr(ai_msg, "tool_calls", None) or []
        final_text = _extract_text_content(ai_msg.content) if not tool_calls else ""

        self._emit(
            "planning_completed",
            "Planning Step Completed",
            "completed",
            (
                f"Selected {len(tool_calls)} tool invocation(s)."
                if tool_calls
                else "Ready to synthesize response from gathered evidence."
            ),
            duration_ms=dur,
            circuit_version=circuit_version,
        )

        return {
            "circuit_version": circuit_version,
            "circuit_context_text": context_text,
            "turn_messages": [ai_msg],
            "tokens_used": tokens,
            "final_response": final_text,
        }

    def _route_after_reasoning(self, state: AgentGraphState) -> str:
        turn_messages = state.get("turn_messages", [])
        if not turn_messages:
            return "end"
        last_msg = turn_messages[-1]
        tool_calls = getattr(last_msg, "tool_calls", None) or []
        if not tool_calls:
            return "end"
        if state.get("tool_call_count", 0) >= self._max_tool_calls:
            return "synthesize"
        return "tools"

    def _node_execute_tools(self, state: AgentGraphState) -> dict[str, Any]:
        self._nodes_visited.append("tools")
        last_msg = state["turn_messages"][-1]
        requested_calls = getattr(last_msg, "tool_calls", None) or []

        current_count = state.get("tool_call_count", 0)
        remaining = max(0, self._max_tool_calls - current_count)

        new_messages: list[BaseMessage] = []
        new_records: list[dict[str, Any]] = []
        executed = 0
        sim_triggered = state.get("simulation_triggered", False)
        cv = state.get("circuit_version")

        prior_sig_counts: dict[tuple[str, str], int] = {}
        for prev in state.get("tool_records", []):
            sig_key = (
                str(prev.get("tool_name", "")),
                json.dumps(prev.get("tool_input") or {}, sort_keys=True, default=str),
            )
            prior_sig_counts[sig_key] = prior_sig_counts.get(sig_key, 0) + 1

        for tc in requested_calls:
            tool_name = tc.get("name", "")
            tool_args = tc.get("args") or {}
            tool_call_id = tc.get("id") or f"call_{current_count + executed}"

            if executed >= remaining:
                err_payload = json.dumps({
                    "error": "TOOL_CALL_LIMIT_REACHED",
                    "message": f"Maximum tool call limit ({self._max_tool_calls}) reached for this turn.",
                })
                new_messages.append(ToolMessage(content=err_payload, tool_call_id=tool_call_id, name=tool_name))
                continue

            call_sig = (
                tool_name,
                json.dumps(tool_args if isinstance(tool_args, dict) else {"arg": tool_args}, sort_keys=True, default=str),
            )
            prior_sig_counts[call_sig] = prior_sig_counts.get(call_sig, 0) + 1
            if prior_sig_counts[call_sig] > 2:
                err_payload = json.dumps({
                    "error": "DUPLICATE_TOOL_CALL",
                    "message": f"Repeated identical call to '{tool_name}' blocked to prevent an infinite tool loop.",
                })
                metrics.record_guardrail_event("tool_loop", action="blocked")
                new_messages.append(ToolMessage(content=err_payload, tool_call_id=tool_call_id, name=tool_name))
                new_records.append({
                    "tool_name": tool_name,
                    "input_summary": _summarize_tool_input(tool_args),
                    "output_summary": f"Duplicate '{tool_name}' loop blocked",
                    "tool_input": tool_args,
                    "tool_output": {"error": "DUPLICATE_TOOL_CALL"},
                    "status": "error",
                    "duration_ms": 0,
                })
                self._emit(
                    "guardrail_blocked",
                    "Duplicate Tool Loop Blocked",
                    "failed",
                    f"Blocked repeated identical call to {tool_name}.",
                    tool_name=tool_name,
                    circuit_version=cv,
                )
                executed += 1
                continue

            tool_fn = self._tool_map.get(tool_name)
            if tool_fn is None:
                err_payload = json.dumps({
                    "error": "UNKNOWN_TOOL",
                    "message": f"Tool '{tool_name}' is not available.",
                })
                new_messages.append(ToolMessage(content=err_payload, tool_call_id=tool_call_id, name=tool_name))
                new_records.append({
                    "tool_name": tool_name,
                    "input_summary": _summarize_tool_input(tool_args),
                    "output_summary": f"Unknown tool '{tool_name}'",
                    "tool_input": tool_args,
                    "tool_output": {"error": "UNKNOWN_TOOL"},
                    "status": "error",
                    "duration_ms": 0,
                })
                self._emit(
                    "operation_failed",
                    "Unknown Tool Rejected",
                    "failed",
                    f"Tool '{tool_name}' is not bound in the agent schema.",
                    tool_name=tool_name,
                    circuit_version=cv,
                )
                executed += 1
                continue

            self._emit(
                "tool_started",
                f"Running {tool_name}",
                "running",
                f"Invoking {tool_name} ({_summarize_tool_input(tool_args)}).",
                tool_name=tool_name,
                circuit_version=cv,
            )
            if tool_name == "simulate_circuit":
                self._emit(
                    "simulation_started",
                    "Simulation Started",
                    "running",
                    f"Executing authoritative Qiskit simulation on circuit v{cv}.",
                    tool_name=tool_name,
                    circuit_version=cv,
                )

            t0 = time.perf_counter()
            try:
                raw_result = tool_fn.invoke(tool_args)
                sanitized = sanitize_tool_output(redact_secrets(str(raw_result), self._settings))
                status = "error" if '"error":' in sanitized else "success"
                if '"CROSS_CIRCUIT_ACCESS_DENIED"' in sanitized:
                    metrics.record_guardrail_event("cross_circuit_tool", action="blocked")
                elif '"RESOURCE_LIMIT_EXCEEDED"' in sanitized or '"INVALID_PARAMETER"' in sanitized:
                    metrics.record_guardrail_event("tool_bounds", action="blocked")
                if (
                    tool_name
                    in (
                        "simulate_circuit",
                        "get_quantum_state",
                        "inspect_selected_qubit",
                        "inspect_bloch_sphere",
                        "get_measurement_probabilities",
                        "explain_simulation_result",
                    )
                    and status == "success"
                ):
                    if tool_name == "simulate_circuit" or '"simulation_status": "completed_auto"' in sanitized:
                        sim_triggered = True
            except Exception as exc:
                sanitized = json.dumps({"error": "TOOL_EXECUTION_ERROR", "message": redact_secrets(str(exc), self._settings)})
                status = "error"

            dur_ms = int(round((time.perf_counter() - t0) * 1000))
            new_messages.append(ToolMessage(content=sanitized, tool_call_id=tool_call_id, name=tool_name))
            try:
                parsed_out: Any = json.loads(sanitized)
            except (json.JSONDecodeError, TypeError):
                parsed_out = sanitized

            out_summary = _summarize_tool_output(tool_name, sanitized)
            new_records.append({
                "tool_name": tool_name,
                "input_summary": _summarize_tool_input(tool_args),
                "output_summary": out_summary,
                "tool_input": tool_args,
                "tool_output": parsed_out,
                "status": status,
                "duration_ms": dur_ms,
            })

            if isinstance(parsed_out, dict):
                if "validation" in parsed_out and isinstance(parsed_out["validation"], dict):
                    self._validation_capture["latest"] = parsed_out["validation"]
                    val_ok = bool(parsed_out["validation"].get("is_valid", False))
                    self._emit(
                        "validation_completed",
                        "Validation Completed",
                        "completed" if val_ok else "failed",
                        f"Structural check passed={val_ok}.",
                        tool_name=tool_name,
                        duration_ms=dur_ms,
                        circuit_version=cv,
                    )
                elif tool_name == "validate_circuit":
                    self._validation_capture["latest"] = parsed_out
                    self._emit(
                        "validation_completed",
                        "Circuit Validated",
                        "completed" if parsed_out.get("is_valid") else "failed",
                        out_summary,
                        tool_name=tool_name,
                        duration_ms=dur_ms,
                        circuit_version=cv,
                    )

            if tool_name == "simulate_circuit" and status == "success":
                self._emit(
                    "simulation_completed",
                    "Simulation Completed",
                    "completed",
                    out_summary,
                    tool_name=tool_name,
                    duration_ms=dur_ms,
                    circuit_version=cv,
                )

            self._emit(
                "tool_completed",
                f"Completed {tool_name}",
                "completed" if status == "success" else "failed",
                out_summary,
                tool_name=tool_name,
                duration_ms=dur_ms,
                circuit_version=cv,
            )
            executed += 1

        return {
            "turn_messages": new_messages,
            "tool_call_count": current_count + executed,
            "tool_records": new_records,
            "simulation_triggered": sim_triggered,
        }

    def _node_synthesize_without_tools(self, state: AgentGraphState) -> dict[str, Any]:
        """Force a final natural-language synthesis when max tool calls are reached."""
        self._nodes_visited.append("synthesize")
        system_prompt = build_system_prompt(
            circuit_id=state["circuit_id"],
            circuit_version=state["circuit_version"],
            circuit_context=state["circuit_context_text"],
        )
        turn_msgs = list(state.get("turn_messages", []))
        extra_tool_msgs: list[BaseMessage] = []
        if turn_msgs:
            last_tool_calls = getattr(turn_msgs[-1], "tool_calls", None) or []
            for idx, tc in enumerate(last_tool_calls):
                extra_tool_msgs.append(
                    ToolMessage(
                        content=json.dumps({
                            "error": "TOOL_CALL_LIMIT_REACHED",
                            "message": f"Maximum tool call limit ({self._max_tool_calls}) reached.",
                        }),
                        tool_call_id=tc.get("id") or f"limit_{idx}",
                        name=tc.get("name", ""),
                    )
                )

        prompt_messages: list[BaseMessage] = [
            SystemMessage(content=system_prompt),
            *state.get("history_messages", []),
            *turn_msgs,
            *extra_tool_msgs,
            HumanMessage(
                content=(
                    "You have reached the maximum tool call budget for this turn. "
                    "Provide a clear, accurate answer using only the tool results and circuit context already gathered."
                )
            ),
        ]
        ai_msg = self._chat_model.invoke(prompt_messages)
        if not isinstance(ai_msg, AIMessage):
            ai_msg = AIMessage(content=_extract_text_content(ai_msg))
        return {
            "turn_messages": [*extra_tool_msgs, ai_msg],
            "tokens_used": _extract_tokens(ai_msg),
            "final_response": _extract_text_content(ai_msg.content),
        }

    def run(
        self,
        *,
        circuit_id: str,
        user_message: str,
        selected_qubit: Optional[str] = None,
        selected_gate_id: Optional[str] = None,
        checkpointer: Optional[BaseCheckpointSaver] = None,
    ) -> dict[str, Any]:
        """Run the compiled graph synchronously and return final graph state."""
        thread_id = make_thread_id(circuit_id)
        initial_state: AgentGraphState = {
            "circuit_id": circuit_id,
            "user_message": user_message,
            "selected_qubit": selected_qubit,
            "selected_gate_id": selected_gate_id,
            "circuit_version": 0,
            "circuit_context_text": "",
            "history_messages": [],
            "turn_messages": [],
            "tool_call_count": 0,
            "tool_records": [],
            "tokens_used": 0,
            "simulation_triggered": False,
            "final_response": "",
        }
        effective_recursion_limit = max(
            int(self._settings.agent_recursion_limit),
            self._max_tool_calls * 2 + 4,
        )
        config = {
            "configurable": {"thread_id": thread_id},
            "recursion_limit": effective_recursion_limit,
        }

        def _invoke_with(cp: BaseCheckpointSaver) -> dict[str, Any]:
            graph = self.build_graph(checkpointer=cp)
            try:
                return graph.invoke(initial_state, config=config)
            except GraphRecursionError:
                snapshot = graph.get_state(config)
                values = dict(snapshot.values) if snapshot and snapshot.values else dict(initial_state)
                if not values.get("final_response"):
                    records = values.get("tool_records", [])
                    if records:
                        summary_lines = [
                            f"- {r.get('tool_name')}: {r.get('output_summary')}"
                            for r in records
                        ]
                        values["final_response"] = (
                            "Reached maximum reasoning steps for this request. "
                            "Here is what I gathered from your circuit:\n" + "\n".join(summary_lines)
                        )
                    else:
                        values["final_response"] = (
                            "Reached maximum reasoning steps before completing the response. "
                            "Please try asking a more specific question about your circuit."
                        )
                return values

        if checkpointer is not None:
            return _invoke_with(checkpointer)

        resolved_path = _resolve_checkpoint_path(self._db, self._settings.agent_checkpoint_db_path)
        if resolved_path is None:
            return _invoke_with(MemorySaver())

        db_path = Path(resolved_path)
        db_path.parent.mkdir(parents=True, exist_ok=True)
        with SqliteSaver.from_conn_string(str(db_path)) as sqlite_cp:
            return _invoke_with(sqlite_cp)


def _resolve_checkpoint_path(db: Session, configured_path: str) -> Optional[str]:
    """Use the bound SQLite file for Layer C checkpoints, or MemorySaver for `:memory:`."""
    try:
        bind = db.get_bind()
        if bind is not None and bind.dialect.name == "sqlite":
            db_file = bind.url.database
            if not db_file or db_file == ":memory:":
                return None
            return db_file
    except Exception:
        pass
    return configured_path


def _serialize_activity_row(row: Any) -> dict[str, Any]:
    return {
        "event_id": row.event_id,
        "execution_id": row.execution_id,
        "circuit_id": row.circuit_id,
        "event_type": row.event_type,
        "title": row.title,
        "status": row.status,
        "description": row.description,
        "tool_name": row.tool_name,
        "duration_ms": row.duration_ms,
        "circuit_version": row.circuit_version,
        "operation_id": row.operation_id,
        "details": row.details_json,
        "created_at": row.created_at.isoformat(),
    }


def _serialize_approval_row(row: Any, current_version: Optional[int] = None) -> dict[str, Any]:
    operations = row.operations_json or []
    return {
        "approval_id": row.approval_id,
        "execution_id": row.execution_id,
        "circuit_id": row.circuit_id,
        "project_id": row.project_id,
        "operation_type": row.operation_type,
        "risk_level": classify_approval_risk(operations),
        "summary": row.summary,
        "base_version": row.base_version,
        "status": row.status,
        "is_stale": (current_version is not None and row.base_version != current_version and row.status == "pending"),
        "operations": operations,
        "proposed_circuit": row.proposed_circuit_json,
        "diff": row.diff_json,
        "validation": row.validation_json,
        "consequences": row.consequences_json,
        "decision_reason": row.decision_reason,
        "applied_version": row.applied_version,
        "simulation_id": row.simulation_id,
        "created_at": row.created_at.isoformat(),
        "decided_at": row.decided_at.isoformat() if row.decided_at else None,
    }


def _build_safe_reasoning_summary(
    *,
    nodes_visited: list[str],
    tool_records: list[dict[str, Any]],
    staging: ProposalStagingContext,
    validation_capture: dict[str, Any],
) -> str:
    """
    Produce an explicit, user-safe reasoning summary strictly from observed steps,
    tool facts, validation status, and staged operations — never exposing hidden
    model chain-of-thought or system prompts.
    """
    parts: list[str] = [f"Executed workflow nodes: {' -> '.join(nodes_visited) or 'context_assembly -> reasoning'}."]
    if tool_records:
        parts.append(
            "Tools invoked: "
            + ", ".join(f"{r['tool_name']} ({r.get('status', 'success')})" for r in tool_records)
            + "."
        )
    latest_val = validation_capture.get("latest")
    if isinstance(latest_val, dict):
        parts.append(f"Validation check: is_valid={latest_val.get('is_valid', True)}.")
    if staging.has_proposals():
        parts.append(
            f"Staged {len(staging.operations)} validated circuit operation(s) awaiting explicit human approval."
        )
    return " ".join(parts)


def run_agent_turn(
    db: Session,
    *,
    circuit_id: str,
    project_id: str,
    user_message: str,
    session_id: str,
    selected_qubit: Optional[str] = None,
    selected_gate_id: Optional[str] = None,
    app_settings: Optional[Settings] = None,
    gateway: Optional[LLMGateway] = None,
    checkpointer: Optional[BaseCheckpointSaver] = None,
) -> AgentRunResult:
    """
    High-level Phase 5 agent turn orchestrator:
      1. Creates persistent `AgentExecutionModel` traceability record.
      2. Emits live WebSocket + DB `AgentActivityEvent` records throughout execution.
      3. Runs LangGraph with read-only + proposal-staged write tools.
      4. Persists `AgentApprovalRequestModel` if circuit edits were proposed.
      5. Persists sanitized memory & returns `AgentRunResult`.
    """
    cfg = app_settings or settings
    gw = gateway or LLMGateway(db, app_settings=cfg)
    memory = ConversationMemory(db, history_window=cfg.agent_history_window)
    thread_id = make_thread_id(circuit_id)

    try:
        input_report = inspect_user_input(user_message, app_settings=cfg)
    except Exception:
        metrics.record_guardrail_event("input", action="blocked")
        raise

    metrics.record_guardrail_event(
        "input",
        action="sanitized" if input_report.secrets_redacted > 0 else "checked",
    )
    safe_user_message = input_report.cleaned_text
    safe_selected_qubit = sanitize_untrusted_context_field(selected_qubit, max_len=64)
    safe_selected_gate_id = sanitize_untrusted_context_field(selected_gate_id, max_len=64)

    circuit_row = repo.get_circuit(db, circuit_id)
    start_version = circuit_row.version if circuit_row is not None else 1

    exec_row = repo.create_agent_execution(
        db,
        circuit_id=circuit_id,
        project_id=project_id,
        session_id=session_id,
        thread_id=thread_id,
        user_message=safe_user_message,
        circuit_version_start=start_version,
        checkpoint_ref=thread_id,
    )
    execution_id = exec_row.execution_id
    emitted_events: list[dict[str, Any]] = []

    def _emit_activity(
        *,
        event_type: str,
        title: str,
        status: str,
        description: str,
        tool_name: Optional[str] = None,
        duration_ms: Optional[int] = None,
        circuit_version: Optional[int] = None,
        operation_id: Optional[str] = None,
        details: Optional[dict[str, Any]] = None,
    ) -> dict[str, Any]:
        safe_desc = strip_private_reasoning(redact_secrets(description))
        row = repo.append_agent_activity_event(
            db,
            execution_id=execution_id,
            circuit_id=circuit_id,
            session_id=session_id,
            event_type=event_type,
            title=title,
            status=status,
            description=safe_desc,
            tool_name=tool_name,
            duration_ms=duration_ms,
            circuit_version=circuit_version,
            operation_id=operation_id,
            details_json=details,
        )
        serialized = _serialize_activity_row(row)
        emitted_events.append(serialized)
        ws_manager.emit_from_thread(
            circuit_id,
            {
                "type": "agent_activity",
                "circuit_id": circuit_id,
                "execution_id": execution_id,
                "event": serialized,
            },
        )
        return serialized

    _emit_activity(
        event_type="request_received",
        title="Agent Received Request",
        status="running",
        description=f"Processing request on circuit v{start_version}.",
        circuit_version=start_version,
    )

    staging = ProposalStagingContext()
    nodes_visited: list[str] = []
    validation_capture: dict[str, Any] = {}

    def _invoke(chat_model: BaseChatModel, _provider: str, _model: str) -> tuple[dict[str, Any], int]:
        runner = QubitLabAgentGraph(
            db,
            chat_model,
            app_settings=cfg,
            default_circuit_id=circuit_id,
            proposal_stage=staging,
            activity_cb=_emit_activity,
            nodes_visited=nodes_visited,
            validation_capture=validation_capture,
        )
        final_state = runner.run(
            circuit_id=circuit_id,
            user_message=safe_user_message,
            selected_qubit=safe_selected_qubit,
            selected_gate_id=safe_selected_gate_id,
            checkpointer=checkpointer,
        )
        return final_state, int(final_state.get("tokens_used", 0))

    if input_report.secrets_redacted > 0:
        _emit_activity(
            event_type="guardrail_sanitized",
            title="Sensitive Input Redacted",
            status="completed",
            description=f"Scrubbed {input_report.secrets_redacted} credential/secret pattern(s) before LLM dispatch.",
            circuit_version=start_version,
        )

    try:
        gw_result: GatewayInvocationResult[dict[str, Any]] = gw.execute(
            _invoke,
            session_id=session_id,
            circuit_id=circuit_id,
        )
    except Exception as exc:
        metrics.record_agent_turn(success=False)
        safe_err = strip_private_reasoning(redact_secrets(getattr(exc, "message", str(exc))))
        _emit_activity(
            event_type="operation_failed",
            title="Agent Execution Failed",
            status="failed",
            description=safe_err,
            circuit_version=start_version,
        )
        repo.update_agent_execution(
            db,
            execution_id,
            status="failed",
            error_message=safe_err,
            nodes_visited_json=nodes_visited,
            circuit_version_end=start_version,
        )
        raise

    final_state = gw_result.value
    raw_final_text = final_state.get("final_response") or ""
    latest_circuit_row = repo.get_circuit(db, circuit_id)
    latest_circuit_obj = (
        Circuit.model_validate(latest_circuit_row.circuit_json)
        if latest_circuit_row is not None
        else None
    )
    latest_sim_pre = repo.get_latest_simulation(db, circuit_id)
    if latest_sim_pre is None:
        sim_status = "not_run"
    elif latest_circuit_obj is not None and latest_sim_pre.result_json.get("circuit_version") != latest_circuit_obj.version:
        sim_status = "stale"
    else:
        sim_status = "completed"

    staged_added_qubits = [
        str(op["qubit_id"])
        for op in staging.operations
        if op.get("action") == "add_qubit" and op.get("qubit_id")
    ]
    tool_records_raw = final_state.get("tool_records", [])
    out_report = apply_output_guardrails(
        raw_final_text,
        app_settings=cfg,
        circuit=latest_circuit_obj,
        has_staged_proposals=staging.has_proposals(),
        staged_added_qubits=staged_added_qubits,
        tool_names_called=[str(r.get("tool_name", "")) for r in tool_records_raw],
        simulation_status=sim_status,
    )
    final_text = out_report.cleaned_text.strip()
    if not final_text:
        final_text = "I inspected your circuit, but could not produce a complete explanation."

    metrics.record_guardrail_event(
        "output",
        action="intervened" if out_report.interventions else "checked",
    )
    if out_report.interventions:
        _emit_activity(
            event_type="guardrail_intervened",
            title="Output Guardrail Verified",
            status="completed",
            description="Applied output guardrail checks: " + ", ".join(out_report.interventions) + ".",
            circuit_version=int(final_state.get("circuit_version", start_version)),
            details={"interventions": out_report.interventions},
        )

    pending_approvals_out: list[dict[str, Any]] = []
    if staging.has_proposals():
        assert staging.base_circuit is not None and staging.working_circuit is not None
        diff = compute_circuit_diff(staging.base_circuit, staging.working_circuit)
        op_type = (
            staging.operations[0]["action"]
            if len(staging.operations) == 1
            else "multi_step_mutation"
        )
        approval_row = repo.create_agent_approval(
            db,
            execution_id=execution_id,
            circuit_id=circuit_id,
            project_id=project_id,
            session_id=session_id,
            operation_type=op_type,
            summary=diff["summary"],
            base_version=staging.base_circuit.version,
            operations_json=staging.operations,
            proposed_circuit_json=staging.working_circuit.model_dump(mode="json"),
            diff_json=diff,
            validation_json=staging.last_validation or {"is_valid": True, "errors": [], "warnings": []},
            consequences_json=staging.consequences,
        )
        app_payload = _serialize_approval_row(approval_row, current_version=staging.base_circuit.version)
        pending_approvals_out.append(app_payload)

        _emit_activity(
            event_type="approval_requested",
            title="Human Approval Requested",
            status="awaiting_approval",
            description=f"Proposed {op_type} ({diff['summary']}) at v{staging.base_circuit.version}; awaiting approval.",
            circuit_version=staging.base_circuit.version,
            operation_id=approval_row.approval_id,
            details={"diff_summary": diff["summary"], "consequences": staging.consequences},
        )
        ws_manager.emit_from_thread(
            circuit_id,
            {
                "type": "approval_requested",
                "circuit_id": circuit_id,
                "execution_id": execution_id,
                "approval": app_payload,
            },
        )

    _emit_activity(
        event_type="response_generated",
        title="Response Generated",
        status="completed",
        description=f"Completed via {gw_result.provider}/{gw_result.model} in {gw_result.latency_ms}ms.",
        duration_ms=gw_result.latency_ms,
        circuit_version=int(final_state.get("circuit_version", start_version)),
    )

    latest_sim = repo.get_latest_simulation(db, circuit_id)
    reasoning_summary = _build_safe_reasoning_summary(
        nodes_visited=nodes_visited,
        tool_records=final_state.get("tool_records", []),
        staging=staging,
        validation_capture=validation_capture,
    )

    # Persist Layer A memory strictly with sanitized text
    safe_memory_user, _ = redact_sensitive_data(safe_user_message, cfg)
    memory.add_user_message(project_id=project_id, circuit_id=circuit_id, content=safe_memory_user)

    tool_summaries: list[ToolCallSummary] = []
    sanitized_tool_records: list[dict[str, Any]] = []
    for rec in final_state.get("tool_records", []):
        memory.add_tool_message(
            project_id=project_id,
            circuit_id=circuit_id,
            tool_name=rec["tool_name"],
            tool_input=rec.get("tool_input"),
            tool_output=rec.get("tool_output"),
            content=rec.get("output_summary"),
        )
        tool_summaries.append(
            ToolCallSummary(
                tool_name=rec["tool_name"],
                input_summary=rec.get("input_summary", ""),
                output_summary=rec.get("output_summary", ""),
                tool_input=rec.get("tool_input"),
                tool_output=rec.get("tool_output"),
                status=rec.get("status", "success"),
                duration_ms=rec.get("duration_ms"),
            )
        )
        sanitized_tool_records.append({
            "tool_name": rec["tool_name"],
            "input_summary": rec.get("input_summary", ""),
            "output_summary": rec.get("output_summary", ""),
            "tool_input": rec.get("tool_input"),
            "tool_output": rec.get("tool_output"),
            "status": rec.get("status", "success"),
            "duration_ms": rec.get("duration_ms"),
        })

    memory.add_assistant_message(project_id=project_id, circuit_id=circuit_id, content=final_text)

    end_version = int(final_state.get("circuit_version", start_version))
    repo.update_agent_execution(
        db,
        execution_id,
        status="awaiting_approval" if pending_approvals_out else "completed",
        assistant_message=final_text,
        reasoning_summary=reasoning_summary,
        provider=gw_result.provider,
        model=gw_result.model,
        tokens_used=gw_result.tokens_used,
        latency_ms=gw_result.latency_ms,
        circuit_version_end=end_version,
        simulation_id=latest_sim.simulation_id if latest_sim else None,
        nodes_visited_json=nodes_visited,
        tool_calls_json=sanitized_tool_records,
        validation_summary_json=validation_capture.get("latest"),
    )

    metrics.record_agent_turn(success=True, tokens_used=gw_result.tokens_used)

    return AgentRunResult(
        thread_id=thread_id,
        circuit_id=circuit_id,
        circuit_version=end_version,
        response=final_text,
        tool_calls=tool_summaries,
        tokens_used=gw_result.tokens_used,
        provider=gw_result.provider,
        model=gw_result.model,
        latency_ms=gw_result.latency_ms,
        simulation_triggered=bool(final_state.get("simulation_triggered", False)),
        execution_id=execution_id,
        reasoning_summary=reasoning_summary,
        pending_approvals=pending_approvals_out,
        activity_events=emitted_events,
    )
