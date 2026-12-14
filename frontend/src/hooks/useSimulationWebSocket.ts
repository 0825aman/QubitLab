/**
 * useSimulationWebSocket — Phase 3 & Phase 5
 *
 * Maintains a WebSocket connection to /api/v1/simulation/ws/{circuitId}.
 * Dispatches real-time simulation, circuit mutation, agent activity, and
 * human approval events across multiSimStore, circuitStore, and agentStore.
 * Also performs REST state recovery on (re)connect so brief disconnects never drop updates.
 */

import { useEffect, useRef } from 'react'
import { useMultiSimStore } from '../store/multiSimStore'
import { useCircuitStore } from '../store/circuitStore'
import { useAgentStore } from '../store/agentStore'
import type { Circuit } from '../types/circuit'
import type { AgentActivityEvent, ApprovalRequest } from '../types/agent'
import type { MeasurementResult, SimulationResult, WsEvent } from '../types/simulation'
import { wsUrl } from '../api/base'

const MAX_RECONNECT_DELAY_MS = 30_000
const BASE_RECONNECT_DELAY_MS = 1_000

function buildWsUrl(circuitId: string): string {
  return wsUrl(`/api/v1/simulation/ws/${circuitId}`)
}

export function useSimulationWebSocket(circuitId: string | null): void {
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectDelayRef = useRef(BASE_RECONNECT_DELAY_MS)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isMountedRef = useRef(true)

  const { setResult, setStatus, setError, setMeasurementResult } = useMultiSimStore()

  useEffect(() => {
    isMountedRef.current = true
    if (!circuitId) return

    function connect() {
      if (!isMountedRef.current || !circuitId) return

      const url = buildWsUrl(circuitId)
      const ws = new WebSocket(url)
      wsRef.current = ws

      ws.onopen = () => {
        reconnectDelayRef.current = BASE_RECONNECT_DELAY_MS
        if (circuitId) {
          useAgentStore.getState().loadPhase5State(circuitId).catch(() => {})
        }
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as WsEvent

          switch (msg.type) {
            case 'initial_state':
            case 'simulation_completed': {
              const incoming = msg.payload as SimulationResult
              const existing = useMultiSimStore.getState().currentResult
              // Avoid replacing identical simulation payloads (preserves active Bloch animations/trails)
              if (
                existing &&
                incoming.simulation_id &&
                existing.simulation_id === incoming.simulation_id &&
                existing.execution_step === incoming.execution_step &&
                !existing.is_stale
              ) {
                break
              }
              setResult(incoming)
              break
            }

            case 'simulation_started':
              setStatus('running')
              break

            case 'simulation_failed':
              setStatus('failed')
              setError((msg.payload as { message?: string })?.message ?? (msg.error as string) ?? 'Simulation failed')
              break

            case 'measurement_result':
              setMeasurementResult(msg.payload as MeasurementResult)
              break

            case 'circuit_updated': {
              const updatedCircuit = msg.circuit as Circuit | undefined
              if (updatedCircuit) {
                useCircuitStore.getState().setCircuit(updatedCircuit)
              }
              break
            }

            case 'agent_activity': {
              const act = msg.event as AgentActivityEvent | undefined
              if (act) {
                useAgentStore.getState().appendActivityEvent(act)
              }
              break
            }

            case 'approval_requested': {
              const app = msg.approval as ApprovalRequest | undefined
              if (app) {
                useAgentStore.getState().upsertApproval(app)
              }
              break
            }

            case 'approval_resolved': {
              const app = msg.approval as ApprovalRequest | undefined
              if (app) {
                useAgentStore.getState().upsertApproval(app)
              } else if (typeof msg.approval_id === 'string' && typeof msg.status === 'string') {
                useAgentStore.getState().markApprovalResolved(
                  msg.approval_id,
                  msg.status as ApprovalRequest['status'],
                  typeof msg.decision_reason === 'string' ? msg.decision_reason : undefined,
                )
              }
              break
            }

            default:
              break
          }
        } catch {
          // ignore malformed messages
        }
      }

      ws.onerror = () => {}

      ws.onclose = () => {
        if (!isMountedRef.current) return
        const delay = reconnectDelayRef.current
        reconnectDelayRef.current = Math.min(delay * 2, MAX_RECONNECT_DELAY_MS)
        reconnectTimerRef.current = setTimeout(connect, delay)
      }
    }

    connect()

    return () => {
      isMountedRef.current = false
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, [circuitId, setResult, setStatus, setError, setMeasurementResult])
}
