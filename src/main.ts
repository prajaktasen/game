import './style.css';
import { GAME_NAME } from './shared/config';
import { normalizeRoomCode } from './shared/util';

document.title = GAME_NAME;
const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
const roomParam = params.get('room');

if (params.has('soundtest')) {
  void import('./audio/soundTest').then((m) => m.startSoundTest(app));
} else if (roomParam !== null) {
  const room = normalizeRoomCode(roomParam);
  if (room) {
    void import('./controller/controllerApp').then((m) => m.startController(app, room));
  } else {
    app.innerHTML = `<div class="bad-room"><h1>${GAME_NAME}</h1><p>"${roomParam.replace(/[^A-Za-z0-9]/g, '')}" is not a valid room code. Room codes are 4 letters, like <b>ABCD</b>.</p></div>`;
  }
} else {
  void import('./host/hostApp').then((m) => m.startHost(app, params.has('debug')));
}
