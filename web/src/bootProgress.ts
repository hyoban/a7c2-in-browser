import type { Copy } from './i18n';

export const BOOT_STEPS: readonly Copy[] = [
  ['下载启动文件', 'Downloading startup files'],
  ['启动 Linux 内核', 'Starting the Linux kernel'],
  ['载入相机系统', 'Loading the camera system'],
];

export interface BootProgress {
  /** Index into BOOT_STEPS. */
  step: number;
  /** Measured share of the current step, or undefined when it cannot be measured. */
  percent?: number;
}

export type ReportProgress = (done: number, total: number) => void;

/** Text for the measured share. A finished share says nothing about the remaining wait. */
export function bootPercent({ percent }: BootProgress) {
  return percent === undefined || percent >= 100 ? '' : ` ${percent}%`;
}
