// Temporary: scrolled-to-bottom shots to check FAB clearance (deleted after the run).
import calm from './calm-shots.mjs';

const storage = calm[0].storage;
const bottom = [{ scroll: 6000 }, { wait: 400 }];
export default [
  { name: 'habits-bottom', path: '/habits', steps: bottom },
  { name: 'focus-bottom', path: '/focus', steps: bottom },
  { name: 'lists-bottom', path: '/inbox', steps: bottom },
  { name: 'upcoming-bottom', path: '/upcoming', steps: bottom },
].map((shot) => ({ ...shot, storage }));
