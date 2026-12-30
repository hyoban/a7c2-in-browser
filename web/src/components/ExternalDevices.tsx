import type { BayState } from '@hyoban/a7c2-model';
import { createSignal, createMemo, createEffect, onCleanup, on } from 'solid-js';
import { tr } from '../i18n';

interface Props {
  bays: BayState;
  routes: number;
  lcd: HTMLCanvasElement;
  mic: { current: MediaStream | null };
  enabled: boolean;
  recording: boolean;
  selected: string;
}

// Keep the optional hardware inputs alive when the user moves to another part.
// Plugging in a virtual cable must never start a real microphone by itself.
export function ExternalDevices(props: Props) {
  const hdmi = createMemo(
    () => props.enabled && !!(props.routes & 512) && props.bays.hdmi?.items.includes('hdmi'),
  );
  const phones = createMemo(() => !!(props.routes & 1024) && props.bays.hdmi?.items.includes('phones'));
  const usb = createMemo(
    () => (!props.enabled || !!(props.routes & 2)) && props.bays['io-ports']?.items.includes('usb'),
  );
  const connected = createMemo(
    () => props.enabled && !!(props.routes & 256) && props.bays['io-ports']?.items.includes('mic'),
  );
  const [active, setActive] = createSignal(false);
  const [error, setError] = createSignal(false);
  let monitor!: HTMLCanvasElement;
  let generation = 0;

  createEffect(() => {
    if (!hdmi() || props.selected !== 'hdmi') return;
    const ctx = monitor?.getContext('2d');
    const timer = setInterval(() => {
      if (ctx && props.lcd) ctx.drawImage(props.lcd, 0, 0);
    }, 66);
    onCleanup(() => clearInterval(timer));
  });

  createEffect(
    on([() => connected(), () => props.mic], () => {
      setActive(false);
      setError(false);
      onCleanup(() => {
        generation++;
        props.mic.current?.getTracks().forEach((track) => track.stop());
        props.mic.current = null;
      });
    }),
  );

  const toggle = async () => {
    if (props.mic.current) {
      props.mic.current.getTracks().forEach((t) => t.stop());
      props.mic.current = null;
      setActive(false);
      return;
    }
    const request = ++generation;
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (request !== generation) {
        input.getTracks().forEach((t) => t.stop());
        return;
      }
      props.mic.current = input;
      setError(false);
      setActive(true);
    } catch {
      if (request === generation) setError(true);
    }
  };

  return (
    <>
      {active() && (
        <div class="detail-actions">
          <button onClick={toggle}>{tr('关闭电脑麦克风', 'Turn off computer microphone')}</button>
        </div>
      )}
      {props.selected === 'hdmi' && (
        <>
          {hdmi() && (
            <figure class="hdmi-output">
              <canvas
                width="640"
                height="480"
                ref={(el) => {
                  monitor = el;
                }}
              />
              <figcaption>{tr('HDMI 模拟监视器', 'Simulated HDMI monitor')}</figcaption>
            </figure>
          )}
          {phones() && <p class="detail-sub">{tr('视频回放已开启声音', 'Sound is on for video playback')}</p>}
        </>
      )}
      {props.selected === 'io-ports' && (
        <div class="detail-actions">
          {usb() && (
            <button popovertarget="sd-photos" disabled={!!props.bays['sd-card']?.items.length}>
              {tr('USB-C · 浏览虚拟卡', 'USB-C · Browse the virtual card')}
            </button>
          )}
          {connected() && !active() && (
            <button disabled={props.recording} aria-pressed={active()} onClick={toggle}>
              {tr('允许录像使用电脑麦克风', 'Use the computer microphone for video')}
            </button>
          )}
          {error() && (
            <p>
              {tr(
                '麦克风不可用，录像将不含声音。',
                'The microphone is unavailable. Videos will have no sound.',
              )}
            </p>
          )}
        </div>
      )}
    </>
  );
}
