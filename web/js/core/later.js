// Tables that are read behind the first picture.
import { status } from './status.js';

/**
 * A table read behind the first picture. `start` begins reading it, once (again after a
 * failure); `need` waits for it, and says what is being waited for if it is not there yet.
 */
export function later(what, load) {
  let reading = null, there = false;
  const start = () => (reading ??= load().then(() => { there = true; }, (error) => { reading = null; throw error; }));
  const need = async () => {
    if (there) return;
    status(`Reading ${what}…`);
    try {
      await start();
    } finally {
      status('');
    }
  };
  return { start, need };
}
