"""
Agent REST & WebSocket router — Phase 4 & Phase 5.

Endpoints:
  POST   /api/v1/agent/chat                              Send message to LangGraph agent
  GET    /api/v1/agent/history/{circuit_id}              Conversation message history
  DELETE /api/v1/agent/history/{circuit_id}              Clear conversation history
  GET    /api/v1/agent/activity/{circuit_id}             Chronological live & historical activity events
  GET    /api/v1/agent/executions/{circuit_id}           Traceable agent execution summaries
  GET    /api/v1/agent/executions/detail/{execution_id}  Detailed Source Explorer trace for one execution
  GET    /api/v1/agent/approvals/{circuit_id}            Pending & resolved action approval requests
  POST   /api/v1/agent/approvals/{approval_id}/approve   Validate version, execute approved mutation & sync
  POST   /api/v1/agent/approvals/{approval_id}/reject    Reject proposed action cleanly (zero circuit mutation)
  WS     /api/v1/agent/ws/{circuit_id}                   Real-time agent activity & approval WebSocket stream
"""

from __future__ import annotations

import json
import threading
import uuid
from datetime import datetime
from typing import Any, Optional

import anyio
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import (
    extract_presented_session_id,
    extract_ws_session_id,
    is_ws_circuit_authorized,
    require_approval_access,
    require_authenticated_user,
    require_circuit_access,
    require_execution_access,
    resolve_effective_llm_for_session,
)
from app.api.ws import manager as ws_manager
from app.config import settings
from app.core.agent.gateway import GatewayUnavailableError, RateLimitExceededError
from app.core.agent.guardrails import (
    PromptGuardrailError,
    sanitize_untrusted_context_field,
    validate_staged_circuit_bounds,
)
from app.core.agent.graph import (
    _serialize_activity_row,
    _serialize_approval_row,
    run_agent_turn,
)
from app.core.agent.memory import ConversationMemory, make_thread_id
from app.core.agent.prompts import sanitize_user_message
from app.core.observability.metrics import metrics
from app.core.circuit.models import Circuit
from app.core.circuit.mutations import CircuitMutationService
from app.core.circuit.validator import CircuitValidator
from app.core.simulation.engine import simulate_circuit
from app.core.simulation.results import SimulationResult
from app.db import repositories as repo
from app.db.database import get_db

router = APIRouter(prefix="/agent", tags=["agent"])

_INFLIGHT_TURN_LOCK = threading.Lock()
_INFLIGHT_TURNS: set[tuple[str, str]] = set()


# ── Request / Response Schemas ────────────────────────────────────────────────

class AgentChatRequest(BaseModel):
    circuit_id: str = Field(min_length=1, max_length=128)
    project_id: Optional[str] = Field(default=None, max_length=128)
    circuit_version: Optional[int] = None
    message: str
    thread_id: Optional[str] = Field(default=None, max_length=128)
    selected_qubit: Optional[str] = Field(default=None, max_length=64)
    selected_gate_id: Optional[str] = Field(default=None, max_length=64)


class ToolCallRecordResponse(BaseModel):
    tool_name: str
    input_summary: str
    output_summary: str
    tool_input: Any = None
    tool_output: Any = None
    status: str = "success"
    duration_ms: Optional[int] = None


class AgentChatResponse(BaseModel):
    thread_id: str
    circuit_id: str
    circuit_version: int
    response: str
    tool_calls: list[ToolCallRecordResponse] = Field(default_factory=list)
    tokens_used: int = 0
    provider: str = ""
    model: str = ""
    latency_ms: int = 0
    simulation_triggered: bool = False
    execution_id: Optional[str] = None
    reasoning_summary: Optional[str] = None
    pending_approvals: list[dict[str, Any]] = Field(default_factory=list)
    activity_events: list[dict[str, Any]] = Field(default_factory=list)


class AgentHistoryMessageResponse(BaseModel):
    id: str
    role: str
    content: Optional[str] = None
    tool_name: Optional[str] = None
    tool_input: Any = None
    tool_output: Any = None
    is_summary: bool = False
    created_at: datetime


class AgentHistoryResponse(BaseModel):
    circuit_id: str
    thread_id: str
    messages: list[AgentHistoryMessageResponse]


class ClearHistoryResponse(BaseModel):
    circuit_id: str
    thread_id: str
    deleted_count: int


class ApprovalDecisionRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=500)


# ── Helpers ───────────────────────────────────────────────────────────────────


def _serialize_execution_summary(row: Any) -> dict[str, Any]:
    return {
        "execution_id": row.execution_id,
        "circuit_id": row.circuit_id,
        "project_id": row.project_id,
        "thread_id": row.thread_id,
        "checkpoint_ref": row.checkpoint_ref,
        "status": row.status,
        "user_message": row.user_message,
        "assistant_message": row.assistant_message,
        "reasoning_summary": row.reasoning_summary,
        "provider": row.provider,
        "model": row.model,
        "tokens_used": row.tokens_used,
        "latency_ms": row.latency_ms,
        "circuit_version_start": row.circuit_version_start,
        "circuit_version_end": row.circuit_version_end,
        "simulation_id": row.simulation_id,
        "nodes_visited": row.nodes_visited_json or [],
        "tool_calls": row.tool_calls_json or [],
        "validation_summary": row.validation_summary_json,
        "error_message": row.error_message,
        "created_at": row.created_at.isoformat(),
        "completed_at": row.completed_at.isoformat() if row.completed_at else None,
    }


def _emit_post_decision_activity(
    db: Session,
    *,
    execution_id: str,
    circuit_id: str,
    session_id: str,
    event_type: str,
    title: str,
    status: str,
    description: str,
    circuit_version: int,
    operation_id: Optional[str] = None,
) -> dict[str, Any]:
    row = repo.append_agent_activity_event(
        db,
        execution_id=execution_id,
        circuit_id=circuit_id,
        session_id=session_id,
        event_type=event_type,
        title=title,
        status=status,
        description=description,
        circuit_version=circuit_version,
        operation_id=operation_id,
    )
    serialized = _serialize_activity_row(row)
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


# ── Chat & History Endpoints ──────────────────────────────────────────────────

@router.post("/chat", response_model=AgentChatResponse)
async def agent_chat(
    body: AgentChatRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AgentChatResponse:
    """Send a user message to the Phase 5 LangGraph agent."""
    try:
        clean_message = sanitize_user_message(body.message)
    except PromptGuardrailError as exc:
        metrics.record_guardrail_event("input", action="blocked")
        raise HTTPException(
            status_code=422,
            detail={
                "error": exc.code,
                "code": exc.code,
                "rule": exc.rule,
                "message": exc.message,
            },
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail={"error": "INVALID_MESSAGE", "message": str(exc)},
        ) from exc

    session_id, _ = require_authenticated_user(db, extract_presented_session_id(request))
    circuit_model = require_circuit_access(db, body.circuit_id, session_id)

    if body.project_id is not None and circuit_model.project_id != body.project_id:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "PROJECT_MISMATCH",
                "message": "The active circuit does not belong to the selected project.",
            },
        )

    if body.circuit_version is not None and circuit_model.version != body.circuit_version:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "VERSION_CONFLICT",
                "message": (
                    f"Circuit version mismatch: client has version {body.circuit_version}, "
                    f"server has version {circuit_model.version}."
                ),
                "current_version": circuit_model.version,
            },
        )

    active_provider, active_model = resolve_effective_llm_for_session(db, session_id, settings)
    effective_settings = (
        settings.model_copy(update={"llm_provider": active_provider, "llm_model": active_model})
        if (active_provider, active_model)
        != (settings.llm_provider.lower().strip(), settings.llm_model.strip())
        else settings
    )

    turn_key = (session_id, circuit_model.circuit_id)
    with _INFLIGHT_TURN_LOCK:
        if turn_key in _INFLIGHT_TURNS:
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "AGENT_TURN_IN_PROGRESS",
                    "message": "An AI request for this circuit is already running. Please wait for it to finish.",
                },
            )
        _INFLIGHT_TURNS.add(turn_key)

    try:
        result = await anyio.to_thread.run_sync(
            lambda: run_agent_turn(
                db,
                circuit_id=circuit_model.circuit_id,
                project_id=circuit_model.project_id,
                user_message=clean_message,
                session_id=session_id,
                selected_qubit=sanitize_untrusted_context_field(body.selected_qubit, max_len=64),
                selected_gate_id=sanitize_untrusted_context_field(body.selected_gate_id, max_len=64),
                app_settings=effective_settings,
            )
        )
    except PromptGuardrailError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "error": exc.code,
                "code": exc.code,
                "rule": exc.rule,
                "message": exc.message,
            },
        ) from exc
    except RateLimitExceededError as exc:
        raise HTTPException(
            status_code=429,
            detail={
                "error": "QUOTA_EXCEEDED",
                "code": exc.code,
                "message": exc.message,
                "provider": active_provider,
                "model": active_model,
            },
        ) from exc
    except GatewayUnavailableError as exc:
        status_code = 429 if exc.code == "quota_exceeded" else 503
        raise HTTPException(
            status_code=status_code,
            detail={
                "error": "QUOTA_EXCEEDED" if exc.code == "quota_exceeded" else "LLM_UNAVAILABLE",
                "code": exc.code,
                "message": exc.message,
                "provider": active_provider,
                "model": active_model,
            },
        ) from exc
    finally:
        with _INFLIGHT_TURN_LOCK:
            _INFLIGHT_TURNS.discard(turn_key)

    if result.simulation_triggered:
        latest_sim = repo.get_latest_simulation(db, circuit_model.circuit_id)
        if latest_sim is not None:
            sim_obj = SimulationResult.model_validate(latest_sim.result_json)
            await ws_manager.broadcast(
                circuit_model.circuit_id,
                {
                    "type": "simulation_completed",
                    "circuit_id": circuit_model.circuit_id,
                    "payload": sim_obj.model_dump(mode="json"),
                },
            )

    return AgentChatResponse(
        thread_id=result.thread_id,
        circuit_id=result.circuit_id,
        circuit_version=result.circuit_version,
        response=result.response,
        tool_calls=[
            ToolCallRecordResponse(
                tool_name=tc.tool_name,
                input_summary=tc.input_summary,
                output_summary=tc.output_summary,
                tool_input=tc.tool_input,
                tool_output=tc.tool_output,
                status=tc.status,
                duration_ms=tc.duration_ms,
            )
            for tc in result.tool_calls
        ],
        tokens_used=result.tokens_used,
        provider=result.provider,
        model=result.model,
        latency_ms=result.latency_ms,
        simulation_triggered=result.simulation_triggered,
        execution_id=result.execution_id,
        reasoning_summary=result.reasoning_summary,
        pending_approvals=result.pending_approvals,
        activity_events=result.activity_events,
    )


@router.get("/history/{circuit_id}", response_model=AgentHistoryResponse)
def get_agent_history(
    circuit_id: str,
    request: Request,
    limit: int = Query(default=20, ge=1, le=200),
    db: Session = Depends(get_db),
) -> AgentHistoryResponse:
    """Return persisted conversation history for a circuit thread."""
    require_circuit_access(db, circuit_id, extract_presented_session_id(request))
    memory = ConversationMemory(db, history_window=limit)
    records = memory.get_history(circuit_id, limit=limit)

    return AgentHistoryResponse(
        circuit_id=circuit_id,
        thread_id=make_thread_id(circuit_id),
        messages=[
            AgentHistoryMessageResponse(
                id=m.id,
                role=m.role,
                content=m.content,
                tool_name=m.tool_name,
                tool_input=m.tool_input,
                tool_output=m.tool_output,
                is_summary=m.is_summary,
                created_at=m.created_at,
            )
            for m in records
        ],
    )


@router.delete("/history/{circuit_id}", response_model=ClearHistoryResponse)
def clear_agent_history(
    circuit_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> ClearHistoryResponse:
    """Delete all persisted conversation messages for a circuit thread."""
    require_circuit_access(db, circuit_id, extract_presented_session_id(request))
    memory = ConversationMemory(db)
    deleted = memory.clear_history(circuit_id)
    return ClearHistoryResponse(
        circuit_id=circuit_id,
        thread_id=make_thread_id(circuit_id),
        deleted_count=deleted,
    )


# ── Phase 5: Live Activity, Traceability & Approval Endpoints ─────────────────

@router.get("/activity/{circuit_id}")
def get_agent_activity(
    circuit_id: str,
    request: Request,
    execution_id: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=250),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Retrieve chronological agent activity events for a circuit or specific execution."""
    presented = extract_presented_session_id(request)
    require_circuit_access(db, circuit_id, presented)
    rows, total = repo.list_agent_activity_events(
        db,
        circuit_id,
        session_id=None,
        execution_id=execution_id,
        limit=limit,
        offset=offset,
    )
    return {
        "circuit_id": circuit_id,
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_serialize_activity_row(r) for r in rows],
    }


@router.get("/executions/{circuit_id}")
def list_agent_executions(
    circuit_id: str,
    request: Request,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List traceable agent execution records for a circuit."""
    presented = extract_presented_session_id(request)
    require_circuit_access(db, circuit_id, presented)
    rows, total = repo.list_agent_executions(
        db,
        circuit_id,
        session_id=None,
        limit=limit,
        offset=offset,
    )
    return {
        "circuit_id": circuit_id,
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_serialize_execution_summary(r) for r in rows],
    }


@router.get("/executions/detail/{execution_id}")
def get_agent_execution_detail(
    execution_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return full Source Explorer traceability record for one execution."""
    caller_sid = extract_presented_session_id(request)
    row = require_execution_access(db, execution_id, caller_sid)
    circuit_model = repo.get_circuit(db, row.circuit_id)
    current_ver = circuit_model.version if circuit_model else row.circuit_version_start

    events, _ = repo.list_agent_activity_events(
        db, row.circuit_id, execution_id=execution_id, limit=250
    )
    approvals = [
        _serialize_approval_row(a, current_version=current_ver)
        for a in repo.list_agent_approvals(db, row.circuit_id, session_id=row.session_id)
        if a.execution_id == execution_id
    ]
    detail = _serialize_execution_summary(row)
    detail["activity_events"] = [_serialize_activity_row(e) for e in events]
    detail["approvals"] = approvals
    return detail


@router.get("/approvals/{circuit_id}")
def list_approvals(
    circuit_id: str,
    request: Request,
    status: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """List approval requests for the circuit belonging to the caller session."""
    presented = extract_presented_session_id(request)
    circuit_model = require_circuit_access(db, circuit_id, presented)
    # Mark any pending approvals from older circuit versions as invalidated automatically
    repo.invalidate_stale_pending_approvals(db, circuit_id, circuit_model.version)

    rows = repo.list_agent_approvals(
        db,
        circuit_id,
        session_id=None,
        status=status,
    )
    return {
        "circuit_id": circuit_id,
        "current_version": circuit_model.version,
        "items": [_serialize_approval_row(r, current_version=circuit_model.version) for r in rows],
    }


@router.post("/approvals/{approval_id}/approve")
async def approve_action(
    approval_id: str,
    request: Request,
    body: Optional[ApprovalDecisionRequest] = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Validate freshness, atomically claim the approval request, execute staged
    circuit mutations through CircuitMutationService, run simulation if eligible,
    and synchronize WebSocket clients.
    """
    caller_sid, _ = require_authenticated_user(db, extract_presented_session_id(request))
    approval, circuit_model = require_approval_access(db, approval_id, caller_sid)

    if approval.status != "pending":
        raise HTTPException(
            status_code=409,
            detail={
                "error": "APPROVAL_ALREADY_RESOLVED",
                "message": f"Approval request is already '{approval.status}' and cannot be re-executed.",
                "status": approval.status,
            },
        )

    if circuit_model.version != approval.base_version:
        repo.transition_agent_approval_status(
            db,
            approval_id=approval_id,
            expected_status="pending",
            new_status="invalidated",
            decided_by_session_id=caller_sid,
            decision_reason=(
                f"Circuit version changed from v{approval.base_version} to v{circuit_model.version} "
                "before approval."
            ),
        )
        _emit_post_decision_activity(
            db,
            execution_id=approval.execution_id,
            circuit_id=circuit_model.circuit_id,
            session_id=approval.session_id,
            event_type="approval_invalidated",
            title="Stale Approval Invalidated",
            status="invalidated",
            description=(
                f"Rejected stale approval at v{approval.base_version}; circuit is now v{circuit_model.version}."
            ),
            circuit_version=circuit_model.version,
            operation_id=approval_id,
        )
        await ws_manager.broadcast(
            circuit_model.circuit_id,
            {
                "type": "approval_resolved",
                "circuit_id": circuit_model.circuit_id,
                "approval_id": approval_id,
                "status": "invalidated",
            },
        )
        raise HTTPException(
            status_code=409,
            detail={
                "error": "STALE_APPROVAL",
                "message": (
                    f"Circuit changed from v{approval.base_version} to v{circuit_model.version} "
                    "after this proposal was created. Re-ask the agent to generate an updated proposal."
                ),
                "base_version": approval.base_version,
                "current_version": circuit_model.version,
            },
        )

    # Atomic claim prevents duplicate execution under concurrent requests / retries
    claimed = repo.transition_agent_approval_status(
        db,
        approval_id=approval_id,
        expected_status="pending",
        new_status="executing",
        decided_by_session_id=caller_sid,
        decision_reason=body.reason if body else None,
    )
    if claimed is None:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "APPROVAL_ALREADY_RESOLVED",
                "message": "Approval request was already processed concurrently.",
            },
        )

    current_circuit = Circuit.model_validate(circuit_model.circuit_json)
    proposed_circuit = Circuit.model_validate(approval.proposed_circuit_json)
    bounds_err = validate_staged_circuit_bounds(
        proposed_circuit,
        app_settings=settings,
        staged_ops_count=len(approval.operations_json or []),
    )
    if bounds_err is not None:
        repo.transition_agent_approval_status(
            db,
            approval_id=approval_id,
            expected_status="executing",
            new_status="failed",
            decided_by_session_id=caller_sid,
            decision_reason=bounds_err,
        )
        raise HTTPException(
            status_code=422,
            detail={"error": "RESOURCE_LIMIT_EXCEEDED", "message": bounds_err},
        )
    safe_reason = sanitize_untrusted_context_field(body.reason, max_len=500) if body and body.reason else None
    svc = CircuitMutationService(db)
    updated_circuit, validation = svc.apply_prevalidated_circuit(
        current=current_circuit,
        proposed=proposed_circuit,
        action=f"AGENT_{approval.operation_type.upper()}",
        summary=f"Approved agent change: {approval.summary}",
        actor="agent",
    )

    if not validation.is_valid:
        repo.transition_agent_approval_status(
            db,
            approval_id=approval_id,
            expected_status="executing",
            new_status="failed",
            decided_by_session_id=caller_sid,
            decision_reason="Validation failed during final approval execution.",
        )
        _emit_post_decision_activity(
            db,
            execution_id=approval.execution_id,
            circuit_id=current_circuit.circuit_id,
            session_id=approval.session_id,
            event_type="operation_failed",
            title="Approved Operation Failed Validation",
            status="failed",
            description="Validation failed during execution of approved mutation.",
            circuit_version=current_circuit.version,
            operation_id=approval_id,
        )
        raise HTTPException(
            status_code=422,
            detail={"error": "VALIDATION_FAILED", "validation": validation.model_dump()},
        )

    # Trigger authoritative Qiskit simulation for immediate synced evidence
    sim_payload: Optional[dict[str, Any]] = None
    sim_id: Optional[str] = None
    if updated_circuit.num_qubits <= settings.auto_simulate_threshold:
        run = repo.create_execution_run(
            db, updated_circuit.circuit_id, updated_circuit.version, run_type="statevector"
        )
        try:
            sim_res = simulate_circuit(updated_circuit)
            sim_record = repo.save_simulation_result(
                db,
                circuit_id=updated_circuit.circuit_id,
                circuit_version=updated_circuit.version,
                result_json=sim_res.model_dump(mode="json"),
            )
            repo.update_execution_run(db, run.run_id, status="completed", num_steps=1)
            sim_payload = sim_res.model_dump(mode="json")
            sim_id = sim_record.simulation_id
        except Exception:
            repo.update_execution_run(db, run.run_id, status="failed")

    final_approval = repo.transition_agent_approval_status(
        db,
        approval_id=approval_id,
        expected_status="executing",
        new_status="approved",
        decided_by_session_id=caller_sid,
        decision_reason=safe_reason or "Approved by user",
        applied_version=updated_circuit.version,
        simulation_id=sim_id,
    )
    repo.update_agent_execution(
        db,
        approval.execution_id,
        status="completed",
        circuit_version_end=updated_circuit.version,
        simulation_id=sim_id,
    )

    _emit_post_decision_activity(
        db,
        execution_id=approval.execution_id,
        circuit_id=updated_circuit.circuit_id,
        session_id=approval.session_id,
        event_type="approval_approved",
        title="User Approved Proposed Action",
        status="completed",
        description=f"Approved '{approval.summary}'; applied v{updated_circuit.version}.",
        circuit_version=updated_circuit.version,
        operation_id=approval_id,
    )
    _emit_post_decision_activity(
        db,
        execution_id=approval.execution_id,
        circuit_id=updated_circuit.circuit_id,
        session_id=approval.session_id,
        event_type="circuit_mutation_completed",
        title="Circuit Modification Completed",
        status="completed",
        description=f"Circuit updated from v{current_circuit.version} to v{updated_circuit.version} by agent.",
        circuit_version=updated_circuit.version,
        operation_id=approval_id,
    )

    serialized_approval = _serialize_approval_row(
        final_approval, current_version=updated_circuit.version
    )
    await ws_manager.broadcast(
        updated_circuit.circuit_id,
        {
            "type": "approval_resolved",
            "circuit_id": updated_circuit.circuit_id,
            "approval_id": approval_id,
            "status": "approved",
            "approval": serialized_approval,
        },
    )
    await ws_manager.broadcast(
        updated_circuit.circuit_id,
        {
            "type": "circuit_updated",
            "circuit_id": updated_circuit.circuit_id,
            "version": updated_circuit.version,
            "circuit": updated_circuit.model_dump(mode="json"),
        },
    )
    if sim_payload is not None:
        await ws_manager.broadcast(
            updated_circuit.circuit_id,
            {
                "type": "simulation_completed",
                "circuit_id": updated_circuit.circuit_id,
                "payload": sim_payload,
            },
        )

    return {
        "approval": serialized_approval,
        "circuit": updated_circuit.model_dump(mode="json"),
        "simulation": sim_payload,
        "validation": validation.model_dump(mode="json"),
    }


@router.post("/approvals/{approval_id}/reject")
async def reject_action(
    approval_id: str,
    request: Request,
    body: Optional[ApprovalDecisionRequest] = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Reject a pending approval request cleanly without mutating the circuit."""
    caller_sid, _ = require_authenticated_user(db, extract_presented_session_id(request))
    approval, circuit_model = require_approval_access(db, approval_id, caller_sid)

    if approval.status != "pending":
        raise HTTPException(
            status_code=409,
            detail={
                "error": "APPROVAL_ALREADY_RESOLVED",
                "message": f"Approval request is already '{approval.status}'.",
                "status": approval.status,
            },
        )

    reason = (body.reason if body and body.reason else None) or "Rejected by user"
    updated_row = repo.transition_agent_approval_status(
        db,
        approval_id=approval_id,
        expected_status="pending",
        new_status="rejected",
        decided_by_session_id=caller_sid,
        decision_reason=reason,
    )
    if updated_row is None:
        raise HTTPException(
            status_code=409,
            detail={"error": "APPROVAL_ALREADY_RESOLVED", "message": "Approval already decided."},
        )

    repo.update_agent_execution(
        db,
        approval.execution_id,
        status="completed",
        circuit_version_end=circuit_model.version,
    )
    _emit_post_decision_activity(
        db,
        execution_id=approval.execution_id,
        circuit_id=circuit_model.circuit_id,
        session_id=approval.session_id,
        event_type="approval_rejected",
        title="User Rejected Proposed Action",
        status="rejected",
        description=f"Rejected '{approval.summary}' ({reason}); circuit remains at v{circuit_model.version}.",
        circuit_version=circuit_model.version,
        operation_id=approval_id,
    )

    serialized = _serialize_approval_row(updated_row, current_version=circuit_model.version)
    await ws_manager.broadcast(
        circuit_model.circuit_id,
        {
            "type": "approval_resolved",
            "circuit_id": circuit_model.circuit_id,
            "approval_id": approval_id,
            "status": "rejected",
            "approval": serialized,
        },
    )
    return {
        "approval": serialized,
        "circuit_version": circuit_model.version,
    }


@router.websocket("/ws/{circuit_id}")
async def websocket_agent_stream(
    circuit_id: str,
    websocket: WebSocket,
    db: Session = Depends(get_db),
) -> None:
    """Real-time WebSocket stream for agent activity events, approvals, and circuit sync."""
    circuit_model = repo.get_circuit(db, circuit_id)
    if circuit_model is None:
        await websocket.close(code=1008, reason="Circuit not found")
        return

    ws_session = extract_ws_session_id(websocket)
    if not is_ws_circuit_authorized(db, circuit_id, ws_session):
        await websocket.close(code=1008, reason="Unauthorized or expired session")
        return

    await ws_manager.connect(circuit_id, websocket)
    try:
        events, _ = repo.list_agent_activity_events(
            db, circuit_id, session_id=None, limit=50
        )
        pending = repo.list_agent_approvals(
            db, circuit_id, session_id=None, status="pending"
        )
        await websocket.send_text(
            json.dumps(
                {
                    "type": "agent_snapshot",
                    "circuit_id": circuit_id,
                    "events": [_serialize_activity_row(e) for e in events],
                    "pending_approvals": [
                        _serialize_approval_row(a, current_version=circuit_model.version)
                        for a in pending
                    ],
                }
            )
        )
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(circuit_id, websocket)
    except Exception:
        ws_manager.disconnect(circuit_id, websocket)
