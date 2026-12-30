import { createSignal } from 'solid-js';

// styles.css follows the same query. The scene needs it as a signal.
const query = window.matchMedia('(prefers-color-scheme: dark)');
const [dark, setDark] = createSignal(query.matches);
query.addEventListener('change', (event) => setDark(event.matches));

export { dark };

/** Scene background. Keep in step with --stage in styles.css. */
export const STAGE_COLOR = { light: 0xf7f7f8, dark: 0x1b1b1e };
