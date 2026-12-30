export const BAYS = {
  'io-ports': { usb: 'USB-C', mic: ['麦克风', 'Microphone'] },
  'sd-card': { card: ['SD 卡', 'SD card'] },
  hdmi: { hdmi: 'Micro HDMI', phones: ['耳机', 'Headphones'] },
  'battery-base': { battery: ['电池', 'Battery'] },
} as const;

export type Bay = keyof typeof BAYS;
export type BayState = Partial<Record<Bay, { open: boolean; items: string[] }>>;
export function isBay(id: string): id is Bay {
  return Object.hasOwn(BAYS, id);
}

export function openBay(state: BayState, id: Bay): BayState {
  return { ...state, [id]: { open: true, items: state[id]?.items ?? [] } };
}

export function changeBay(state: BayState, id: Bay, item?: string): BayState {
  const current = state[id];
  if (!item) {
    if (!current?.open) return openBay(state, id);
    // Closing retracts protruding accessories, but cannot put removed media back.
    return { ...state, [id]: { open: false, items: current.items.filter((key) => key === 'removed') } };
  }
  if (!current?.open) return state;
  const items = current.items;
  const next =
    id === 'battery-base' || id === 'sd-card'
      ? item === 'removed'
        ? ['removed']
        : items.length
          ? []
          : [id === 'sd-card' ? 'card' : 'battery']
      : items.includes(item)
        ? items.filter((key) => key !== item)
        : [...items, item];
  return { ...state, [id]: { open: true, items: next } };
}
