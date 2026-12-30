import { LENS_SPECS, type LensId } from '@hyoban/a7c2-model';
import { CAMERA_PARTS, type ViewId } from './cameraParts';

const VIEWS: readonly string[] = ['front', 'rear', 'top', 'side', 'bottom'] satisfies ViewId[];
const LENS_DETAILS = ['iris', 'glass', 'click-switch', 'rear-mount'] as const;
export type LensDetail = (typeof LENS_DETAILS)[number];

/** The part of the scene that a link can restore. */
export interface SceneState {
  /** The open part card, or an empty string. */
  part: string;
  /** Lens close-up, only with the lens card open. */
  detail?: LensDetail;
  /** Only set when it differs from the view that the part opens with. */
  view?: ViewId;
  lens: LensId | 'cap' | 'none';
  look: 'silver' | 'black' | 'lineart';
  explode: boolean;
}

const DEFAULTS = { lens: 'fe2070g', look: 'silver' } as const;
const KEYS = ['part', 'detail', 'view', 'lens', 'look', 'explode'] as const;

export function isLensDetail(value: string | null | undefined): value is LensDetail {
  return LENS_DETAILS.some((detail) => detail === value);
}

/** Ignore values that are missing or unknown, so an old link still opens. */
export function readScene(search: string): SceneState {
  const params = new URLSearchParams(search);
  const part = CAMERA_PARTS.find((spec) => spec.id === params.get('part'))?.id ?? '';
  const detail = params.get('detail');
  const view = params.get('view');
  const lens = params.get('lens') ?? '';
  const look = params.get('look');
  return {
    part,
    detail: part === 'fe40g' && isLensDetail(detail) ? detail : undefined,
    view: view && VIEWS.includes(view) ? (view as ViewId) : undefined,
    lens:
      lens === 'cap' || lens === 'none' || Object.hasOwn(LENS_SPECS, lens)
        ? (lens as SceneState['lens'])
        : DEFAULTS.lens,
    look: look === 'black' || look === 'lineart' ? look : DEFAULTS.look,
    explode: params.get('explode') === '1',
  };
}

/** Defaults are left out. Other parameters, such as campaign tags, are kept. */
export function writeScene(state: SceneState, search: string): string {
  const params = new URLSearchParams(search);
  for (const key of KEYS) params.delete(key);
  if (state.part) params.set('part', state.part);
  if (state.detail) params.set('detail', state.detail);
  if (state.view) params.set('view', state.view);
  if (state.lens !== DEFAULTS.lens) params.set('lens', state.lens);
  if (state.look !== DEFAULTS.look) params.set('look', state.look);
  if (state.explode) params.set('explode', '1');
  const text = params.toString();
  return text && '?' + text;
}
