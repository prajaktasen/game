/** Display name of the game. Change it here and it changes everywhere. */
export const GAME_NAME = 'Blob Smash';

/**
 * Prefix for PeerJS ids on the public signaling server. Kept separate from
 * GAME_NAME so renaming the game does not break anything; bump the version
 * suffix if the network protocol changes incompatibly.
 */
export const PEER_ID_PREFIX = 'blobbump-v1-';
