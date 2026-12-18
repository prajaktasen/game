# Blob Smash

A party game for 2–12 players. One big screen (a laptop or TV browser) shows the arena. Everyone else joins on their phone and uses it as a controller.

Players are blobs on a platform that keeps shrinking. Bump the other blobs off the edge. The last blob standing wins the round, and the first player to win enough rounds wins the match.

## Run it

```bash
npm install
npm run dev
```

Open the big-screen page, then scan the QR code with each phone. Add `?debug` to the URL to play with bots and keyboard players, without phones.

## What the game does

- **Joining:** each player picks a name and a color on their phone. The first phone to join is the host. The host starts the game, starts each next round, and sends everyone back to the lobby when the match ends.
- **Controls:** the left half of the phone is a joystick. The right half is a button. Hold it to charge a dash, and let go to dash.
- **Shrinking platform:** if your blob's center leaves the platform, you are out.
- **Ghosts:** when you are out, you float over the arena as a ghost and drop a bomb, a bounce pad, or an ice patch on the others. These shove and slide blobs but never knock anyone out directly.
- **Goo:** touching it makes you big for a few seconds. You are heavier and harder to push, but slower.
- **Gift boxes:** touching one gives a random prank, such as reversed controls or a banana peel.
- **Power-ups:** each player gets one secret power-up per round, shown only on their phone. It is Freeze, Gravity Pull, or Decoy, and it can be used once.
- **Showdown:** when two blobs are left, the camera zooms in and the platform shrinks faster.
- **Crown:** the player with the most round wins wears a crown.
- **Sound:** music and cartoon sound effects are generated in the browser. Press M to mute. Open `?soundtest` to listen to every sound.

## If phones can't connect

Phones and the big screen need to reach each other directly. Some public, school, or work Wi-Fi blocks this. If phones get stuck on "Connecting…", put the laptop and all the phones on one phone's hotspot. Every device also needs internet access to set up the connection.

## Changing the game

All the tuning numbers are in `src/sim/balance.ts`. The game's name is in `src/shared/config.ts`.

## Sounds

Every sound is made in the browser; no files are needed. To use your own recording instead, put it in `public/sounds/` named after the sound id: `<id>.mp3`, `.ogg` or `.wav`. For several variants use `<id>_1`, `<id>_2`, and so on. Anything missing falls back to the built-in sound. Settings for the built-in sounds are in `src/audio/soundConfig.ts`. Volumes are in the `?soundtest` page and are remembered.
