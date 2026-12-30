import { resolve } from 'node:path';

const root = process.env.A7C2_FW_ROOT || resolve(import.meta.dirname, '..');
const firmware = resolve(root, 'unpacked/firmware-root');
const shim = resolve(root, 'shim');
const application = resolve(firmware, '0800_appli');

// The static build must never package a local settings backup.
export const factoryBackup = resolve(firmware, '0110_backup/SYSIPSX-DSLR/PP/CX89701_ALLLANG.bin');
export const firmwareFiles = {
  nflasha7: resolve(firmware, '0700_part_image/dev/nflasha7'),
  nflasha15: resolve(firmware, '0700_part_image/dev/nflasha15'),
  'libosal_uipc.so': resolve(shim, 'libosal_uipc.so'),
  'libsony_preload.so': resolve(shim, 'libsony_preload.so'),
  'libIMDB.so': resolve(shim, 'libIMDB.so'),
  'Backup.bin': resolve(shim, 'Backup.bin'),
  'DmmCfg.bin': resolve(application, 'setting/DmmCfg.bin'),
  'ulogio.bin': resolve(application, 'setting/ulogio.bin'),
  'MYingHeiC-GB18030-SJ_wIcon.ltt': resolve(application, 'tmp/images/MYingHeiC-GB18030-SJ_wIcon.ltt'),
  'MYingHeiC-Big5-SJ_wIcon.ltt': resolve(application, 'tmp/images/MYingHeiC-Big5-SJ_wIcon.ltt'),
};
