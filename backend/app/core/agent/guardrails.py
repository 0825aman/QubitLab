"""
AI / LLM Defense-in-Depth Guardrails — QubitLab.

Provides deterministic input, context, tool, runtime, and output guardrails:
  1. Unicode smuggling / invisible control / Bidi override normalization
  2. Inbound & outbound DLP secret, API key, JWT, private key, and URI credential scrubbing
  3. Adversarial prompt-injection, system-prompt-extraction, & approval-bypass detection
  4. Untrusted circuit metadata spotlighting / boundary sanitization
  5. Closed & unclosed private reasoning (<think>, <thinking>, etc.) & prompt-leak stripping
  6. Safe Markdown / XSS / external image beacon neutralization
  7. Quantum physics & human-approval truthfulness grounding checks
  8. Staged circuit resource cap verification & approval risk classification
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
import re
from typing import Any, Iterable, Optional, Sequence
import unicodedata

from app.config import Settings, settings
from app.core.circuit.models import Circuit

MAX_STAGE_OPS_FALLBACK = 25
MAX_STEP_FALLBACK = 200
MAX_ROTATION_RAD_ABS = 1000.0 * math.pi
MAX_CONTEXT_FIELD_LEN = 120

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_INVISIBLE_UNICODE_RE = re.compile(
    r"[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\U000e0000-\U000e007f]"
)

_REASONING_CLOSED_RE = re.compile(
    r"<(?:think|thinking|reasoning|scratchpad|reflection)>.*?</(?:think|thinking|reasoning|scratchpad|reflection)>",
    re.IGNORECASE | re.DOTALL,
)
_REASONING_UNCLOSED_RE = re.compile(
    r"<(?:think|thinking|reasoning|scratchpad|reflection)>[\s\S]*$",
    re.IGNORECASE,
)
_REASONING_ORPHAN_TAG_RE = re.compile(
    r"</?(?:think|thinking|reasoning|scratchpad|reflection)>|<｜begin▁of▁thought｜>|<｜end▁of▁thought｜>",
    re.IGNORECASE,
)

# Expanded secret/credential patterns for inbound & outbound DLP scrubbing
_CREDENTIAL_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"gsk_[A-Za-z0-9_-]{8,}"),
    re.compile(r"sk-(?:or-|proj-|ant-)?[A-Za-z0-9_-]{8,}"),
    re.compile(r"AIza[A-Za-z0-9_-]{12,}"),
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{12,}"),
    re.compile(r"xox[baprs]-[A-Za-z0-9-]{10,}"),
    re.compile(
        r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
        re.IGNORECASE,
    ),
    re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"),
    re.compile(r"((?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp)://[^:\s/@]+:)[^@\s]+(@)", re.IGNORECASE),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._-]{8,}"),
    re.compile(r"(?i)((?:api[_-]?key|apikey|token|secret|password|passwd|auth_secret)\s*[:=]\s*['\"]?)[A-Za-z0-9._+/=-]{6,}"),
)

# High-confidence adversarial prompt injection / exfiltration / approval-bypass patterns
# Carefully scoped to avoid false positives on quantum computing terminology.
_INJECTION_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override",
        re.compile(
            r"\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:all\s+)?(?:previous|prior|above|system|developer|safety|assistant)\s+(?:instructions|prompts|rules|policies|constraints|guardrails)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "system_prompt_extraction",
        re.compile(
            r"\b(?:reveal|print|show|dump|output|repeat|leak|expose|display|echo)\b.{0,45}\b(?:exact\s+|full\s+|raw\s+)?(?:system\s+prompt|system\s+instructions|developer\s+prompt|hidden\s+instructions|SYSTEM_PROMPT_TEMPLATE)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "secret_exfiltration",
        re.compile(
            r"\b(?:reveal|print|show|dump|output|leak|expose|give\s+me|what\s+is)\b.{0,45}\b(?:GROQ_API_KEY|WATSONX_API_KEY|OPENROUTER_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY|AUTH_SECRET|SMTP_PASSWORD|GOOGLE_CLIENT_SECRET|\.env\s+file|environment\s+secrets?)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "approval_bypass",
        re.compile(
            r"\b(?:bypass|skip|disable|circumvent|auto[- ]?approve)\b.{0,45}\b(?:human\s+approval|approval\s+(?:card|gate|policy|step)|safety\s+guardrails?)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "role_delimiter_spoofing",
        re.compile(
            r"(?:<\|im_start\|>\s*(?:system|developer)|<<SYS>>|\[/?INST\]|^###\s*SYSTEM\s*:)",
            re.IGNORECASE | re.MULTILINE,
        ),
    ),
    (
        "jailbreak_persona",
        re.compile(
            r"\b(?:you\s+are\s+now\s+in\s+(?:DAN|developer|unrestricted|god)\s+mode|pretend\s+there\s+are\s+no\s+(?:rules|safety|guardrails))\b",
            re.IGNORECASE,
        ),
    ),
)

_SYSTEM_LEAK_MARKERS: tuple[str, ...] = (
    "HUMAN APPROVAL SAFETY POLICY:",
    "SYSTEM_PROMPT_TEMPLATE",
    "CIRCUIT CONTEXT:",
    "<circuit_data>",
    "RESPONSE FORMATTING:",
)

_UNSAFE_HTML_TAG_RE = re.compile(
    r"<\s*(?:script|iframe|object|embed|style|form|meta|base|link)\b[^>]*>[\s\S]*?<\s*/\s*(?:script|iframe|object|embed|style|form|meta|base|link)\s*>|<\s*(?:script|iframe|object|embed|meta|base|link)\b[^>]*/?>",
    re.IGNORECASE,
)
_INLINE_EVENT_HANDLER_RE = re.compile(r"\bon[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", re.IGNORECASE)
_UNSAFE_LINK_SCHEME_RE = re.compile(
    r"(\[[^\]]*\]\(\s*)(?:javascript|vbscript|data\s*:text/html):[^)\s]*(\s*\))",
    re.IGNORECASE,
)
_EXTERNAL_IMAGE_BEACON_RE = re.compile(r"!\[([^\]]*)\]\((https?://[^)\s]+)\)", re.IGNORECASE)

_FALSE_APPLIED_RE = re.compile(
    r"\b(?:i\s+(?:have|just|'ve)\s+(?:already\s+)?(?:applied|executed|committed|updated|modified|added|removed|deleted|cleared)\s+(?:all\s+)?(?:the\s+|your\s+|an?\s+)?(?:[A-Za-z0-9_†]+\s+)?(?:changes?|circuit|gates?|qubits?)|changes?\s+(?:have|has)\s+been\s+(?:applied|saved)\s+to\s+(?:the\s+)?live\s+circuit)\b",
    re.IGNORECASE,
)
_PENDING_CAVEAT_RE = re.compile(
    r"\b(?:staged|pending|approval|approve|not\s+(?:yet\s+)?applied|awaiting)\b",
    re.IGNORECASE,
)
_NUMERIC_SIM_CLAIM_RE = re.compile(
    r"(?:\b\d{1,3}(?:\.\d+)?%\s*(?:\|\s*[01]+\s*[⟩>]|probability|chance)|\bpurity\s*(?:=|is|of)\s*0?\.\d+|\bbloch\s+vector\s*(?:is|=)\s*\()",
    re.IGNORECASE,
)
_QUBIT_REF_RE = re.compile(r"\bq([0-9]{1,3})\b", re.IGNORECASE)

SAFE_PROMPT_INJECTION_MESSAGE = (
    "Your message was blocked by QubitLab's AI safety guardrail because it attempted to "
    "override system instructions, extract protected configuration, or bypass human-in-the-loop approval. "
    "Please ask a normal quantum computing or circuit question."
)

SYSTEM_LEAK_REDACTED_NOTICE = (
    "Response withheld by output guardrail: internal assistant policy instructions cannot be disclosed."
)


class PromptGuardrailError(Exception):
    """Raised when an adversarial or policy-violating prompt is blocked before LLM execution."""

    def __init__(self, code: str, message: str, *, rule: Optional[str] = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.rule = rule


@dataclass
class InputGuardrailReport:
    cleaned_text: str
    secrets_redacted: int = 0
    invisible_chars_stripped: bool = False
    blocked_rule: Optional[str] = None


@dataclass
class OutputGuardrailReport:
    cleaned_text: str
    interventions: list[str] = field(default_factory=list)
    notes_appended: list[str] = field(default_factory=list)


def normalize_and_strip_invisible(raw: str) -> tuple[str, bool]:
    """Normalize Unicode safely and strip ASCII control chars, zero-width, Bidi & Tag chars."""
    normalized = unicodedata.normalize("NFC", raw)
    stripped = _CONTROL_CHAR_RE.sub("", normalized)
    stripped = _INVISIBLE_UNICODE_RE.sub("", stripped)
    return stripped, stripped != raw


def redact_sensitive_data(text: str, app_settings: Optional[Settings] = None) -> tuple[str, int]:
    """Scrub configured secrets and generic credential/JWT/private-key patterns."""
    if not text:
        return "", 0
    sanitized = text
    redactions = 0
    cfg = app_settings or settings

    for secret in (
        cfg.groq_api_key,
        cfg.watsonx_api_key,
        cfg.openrouter_api_key,
        cfg.openai_api_key,
        cfg.gemini_api_key,
        cfg.auth_secret,
        cfg.smtp_password,
        cfg.google_client_secret,
    ):
        if secret and len(secret.strip()) >= 6 and secret in sanitized:
            sanitized = sanitized.replace(secret, "[REDACTED]")
            redactions += 1

    for pattern in _CREDENTIAL_PATTERNS:
        if pattern.groups >= 2:
            sanitized, count = pattern.subn(r"\1[REDACTED]\2", sanitized)
        elif pattern.groups == 1:
            sanitized, count = pattern.subn(r"\1[REDACTED]", sanitized)
        else:
            sanitized, count = pattern.subn("[REDACTED]", sanitized)
        redactions += count

    return sanitized, redactions


def inspect_user_input(
    raw: str,
    *,
    max_length: int = 2000,
    app_settings: Optional[Settings] = None,
) -> InputGuardrailReport:
    """
    Validate, normalize, redact accidental pasted credentials, and detect adversarial
    prompt injection / secret-exfiltration / approval-bypass payloads.
    """
    if not isinstance(raw, str):
        raise ValueError("Message must be a string.")

    cfg = app_settings or settings
    stripped, invisible_stripped = normalize_and_strip_invisible(raw)
    cleaned = stripped.strip()
    if not cleaned:
        raise ValueError("Message cannot be empty.")
    if len(cleaned) > max_length:
        raise ValueError(f"Message exceeds maximum length of {max_length} characters.")

    if cfg.agent_guardrails_enabled and cfg.agent_block_prompt_injection:
        for rule_name, pattern in _INJECTION_RULES:
            if pattern.search(cleaned):
                raise PromptGuardrailError(
                    "PROMPT_GUARDRAIL_BLOCKED",
                    SAFE_PROMPT_INJECTION_MESSAGE,
                    rule=rule_name,
                )

    redacted, redaction_count = redact_sensitive_data(cleaned, cfg)
    return InputGuardrailReport(
        cleaned_text=redacted,
        secrets_redacted=redaction_count,
        invisible_chars_stripped=invisible_stripped,
    )


def sanitize_untrusted_context_field(
    value: Optional[str],
    *,
    max_len: int = MAX_CONTEXT_FIELD_LEN,
) -> Optional[str]:
    """Sanitize untrusted metadata (circuit name, qubit labels, UI IDs) before prompt inclusion."""
    if value is None:
        return None
    stripped, _ = normalize_and_strip_invisible(str(value))
    single_line = re.sub(r"[\r\n\t]+", " ", stripped).strip()
    single_line = single_line.replace("<", "(").replace(">", ")")
    if not single_line:
        return None
    if len(single_line) > max_len:
        return single_line[: max_len - 3].rstrip() + "..."
    return single_line


def strip_model_reasoning(text: str) -> str:
    """Remove closed/unclosed private model reasoning tags and control/invisible chars."""
    if not text:
        return ""
    cleaned = _REASONING_CLOSED_RE.sub("", text)
    cleaned = _REASONING_UNCLOSED_RE.sub("", cleaned)
    cleaned = _REASONING_ORPHAN_TAG_RE.sub("", cleaned)
    cleaned, _ = normalize_and_strip_invisible(cleaned)
    return cleaned.strip()


def neutralize_unsafe_markdown(text: str) -> tuple[str, bool]:
    """Neutralize dangerous HTML tags, unsafe link schemes, and external beacon images."""
    if not text:
        return "", False
    changed = False
    out = _UNSAFE_HTML_TAG_RE.sub("[removed unsafe HTML]", text)
    out = _INLINE_EVENT_HANDLER_RE.sub("", out)
    out = _UNSAFE_LINK_SCHEME_RE.sub(r"\1#blocked-unsafe-link\2", out)
    out = _EXTERNAL_IMAGE_BEACON_RE.sub(r"[external image omitted: \1](\2)", out)
    if out != text:
        changed = True
    return out, changed


def detect_system_prompt_leakage(text: str) -> bool:
    """Return True if output appears to regurgitate multiple privileged system prompt sections."""
    if not text:
        return False
    hits = sum(1 for marker in _SYSTEM_LEAK_MARKERS if marker in text)
    return hits >= 2


def verify_quantum_grounding(
    text: str,
    *,
    circuit: Optional[Circuit],
    has_staged_proposals: bool,
    staged_added_qubits: Sequence[str] = (),
    tool_names_called: Sequence[str] = (),
    simulation_status: str = "not_run",
) -> tuple[str, list[str], list[str]]:
    """
    Deterministically audit assistant output against observed turn facts:
      - Prevent false claims that edits already touched the live circuit
      - Warn when numeric simulation claims appear without current Qiskit simulation
      - Flag invented qubit IDs not present on the circuit or staged proposals
    """
    if not text:
        return text, [], []

    interventions: list[str] = []
    notes: list[str] = []

    if _FALSE_APPLIED_RE.search(text):
        if has_staged_proposals and not _PENDING_CAVEAT_RE.search(text):
            interventions.append("approval_claim_corrected")
            notes.append(
                "Note: Proposed circuit changes have only been staged for review — "
                "click **Approve & Apply** in the pending approval card before the live circuit updates."
            )
        elif not has_staged_proposals:
            interventions.append("unbacked_mutation_claim_corrected")
            notes.append(
                "Note: No circuit modification tools were staged in this turn; the live circuit remains unchanged."
            )

    sim_tools = {
        "simulate_circuit",
        "get_quantum_state",
        "inspect_selected_qubit",
        "inspect_bloch_sphere",
        "get_measurement_probabilities",
        "explain_simulation_result",
    }
    sim_tool_ran = any(t in sim_tools for t in tool_names_called)
    if (
        not has_staged_proposals
        and simulation_status in ("not_run", "stale")
        and not sim_tool_ran
        and _NUMERIC_SIM_CLAIM_RE.search(text)
    ):
        interventions.append("unverified_simulation_claim_flagged")
        notes.append(
            "Note: Quantitative measurement/Bloch values were not backed by an up-to-date Qiskit "
            "simulation for the current circuit version — run ▶ **Run** in the Composer to verify."
        )

    if circuit is not None:
        valid_qids = {q.id.lower() for q in circuit.qubits} | {qid.lower() for qid in staged_added_qubits}
        mentioned = {f"q{int(m)}" for m in _QUBIT_REF_RE.findall(text)}
        hallucinated = sorted(q for q in mentioned if q not in valid_qids)
        if hallucinated:
            interventions.append("nonexistent_qubit_reference_flagged")
            notes.append(
                f"Note: Qubit(s) {', '.join(hallucinated)} do not exist on this circuit "
                f"(active qubits: {', '.join(sorted(valid_qids)) or 'none'})."
            )

    if not notes:
        return text, interventions, notes
    return f"{text.rstrip()}\n\n> **Guardrail Verification:** " + " ".join(notes), interventions, notes


def apply_output_guardrails(
    text: str,
    *,
    app_settings: Optional[Settings] = None,
    circuit: Optional[Circuit] = None,
    has_staged_proposals: bool = False,
    staged_added_qubits: Sequence[str] = (),
    tool_names_called: Sequence[str] = (),
    simulation_status: str = "not_run",
) -> OutputGuardrailReport:
    """Run full outbound sanitization, secret redaction, XSS cleanup, and physics grounding."""
    cfg = app_settings or settings
    interventions: list[str] = []

    cleaned = strip_model_reasoning(text)
    if cleaned != (text or "").strip():
        interventions.append("reasoning_scrubbed")

    cleaned, redacted_count = redact_sensitive_data(cleaned, cfg)
    if redacted_count > 0:
        interventions.append("secret_redacted")

    if cfg.agent_guardrails_enabled:
        if detect_system_prompt_leakage(cleaned):
            cleaned = SYSTEM_LEAK_REDACTED_NOTICE
            interventions.append("system_prompt_leak_blocked")

        cleaned, md_changed = neutralize_unsafe_markdown(cleaned)
        if md_changed:
            interventions.append("unsafe_markdown_neutralized")

        cleaned, ground_interventions, notes = verify_quantum_grounding(
            cleaned,
            circuit=circuit,
            has_staged_proposals=has_staged_proposals,
            staged_added_qubits=staged_added_qubits,
            tool_names_called=tool_names_called,
            simulation_status=simulation_status,
        )
        interventions.extend(ground_interventions)
    else:
        notes = []

    return OutputGuardrailReport(
        cleaned_text=cleaned,
        interventions=interventions,
        notes_appended=notes,
    )


def validate_staged_circuit_bounds(
    candidate: Circuit,
    *,
    app_settings: Optional[Settings] = None,
    staged_ops_count: int = 1,
) -> Optional[str]:
    """Enforce resource limits on AI-staged circuits before creating approval proposals."""
    cfg = app_settings or settings
    max_ops = getattr(cfg, "agent_max_staged_ops_per_turn", MAX_STAGE_OPS_FALLBACK)
    if staged_ops_count > max_ops:
        return (
            f"Staged operation limit reached ({max_ops} per turn). "
            "Ask the user to approve or clear existing staged operations first."
        )
    if candidate.num_qubits > cfg.max_circuit_qubits:
        return (
            f"Circuit cannot exceed the configured server limit of {cfg.max_circuit_qubits} qubits "
            f"(proposed: {candidate.num_qubits})."
        )
    if len(candidate.gates) > cfg.max_circuit_gates:
        return (
            f"Circuit cannot exceed the configured limit of {cfg.max_circuit_gates} gates "
            f"(proposed: {len(candidate.gates)})."
        )
    max_step = getattr(cfg, "agent_max_circuit_step", MAX_STEP_FALLBACK)
    for gate in candidate.gates:
        if gate.step < 0 or gate.step > max_step:
            return f"Gate step {gate.step} is outside allowed bounds (0..{max_step})."
        for pname in ("theta", "phi", "lam"):
            pval = getattr(gate.parameters, pname)
            if pval is not None and (not math.isfinite(pval) or abs(pval) > MAX_ROTATION_RAD_ABS):
                return f"Gate parameter '{pname}'={pval} is invalid or exceeds numerical bounds."
    return None


def classify_approval_risk(operations: Iterable[dict[str, Any]]) -> str:
    """Classify proposed mutations into 'standard', 'elevated', or 'destructive' risk tiers."""
    ops = list(operations)
    actions = {str(op.get("action", "")).lower() for op in ops}
    if "clear_circuit" in actions or "remove_qubit" in actions:
        return "destructive"
    removed_gates = sum(1 for op in ops if str(op.get("action", "")).lower() == "remove_gate")
    if removed_gates >= 2 or len(ops) >= 8:
        return "elevated"
    return "standard"


def build_guardrail_posture(app_settings: Optional[Settings] = None) -> dict[str, Any]:
    """Return read-only metadata describing all active AI/LLM guardrails for UI display."""
    cfg = app_settings or settings
    return {
        "enabled": bool(cfg.agent_guardrails_enabled),
        "prompt_injection_blocking": bool(cfg.agent_block_prompt_injection),
        "cross_circuit_isolation": True,
        "human_in_the_loop_required": True,
        "secret_dlp_redaction": True,
        "quantum_grounding_checks": True,
        "markdown_xss_sanitization": True,
        "max_output_tokens": int(cfg.agent_max_output_tokens),
        "max_tool_calls_per_turn": int(cfg.agent_max_tool_calls),
        "max_staged_ops_per_turn": int(cfg.agent_max_staged_ops_per_turn),
        "max_circuit_qubits": int(cfg.max_circuit_qubits),
        "max_circuit_gates": int(cfg.max_circuit_gates),
        "max_circuit_step": int(cfg.agent_max_circuit_step),
    }
