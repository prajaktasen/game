import type { HostActionMsg, Phase } from '../shared/protocol';

/**
 * Should a host action from a phone be obeyed? The big screen validates every one:
 * only the current host may send them, and only in the phase where they make sense.
 */
export function isValidHostAction(
  action: HostActionMsg['t'],
  o: { senderIsHost: boolean; phase: Phase; connectedPlayers: number },
): boolean {
  if (!o.senderIsHost) return false;
  switch (action) {
    case 'hostStart':
      return o.phase === 'lobby' && o.connectedPlayers >= 2;
    case 'hostNextRound':
      return o.phase === 'roundOver';
    case 'hostBackToLobby':
      return o.phase === 'matchOver';
  }
}
