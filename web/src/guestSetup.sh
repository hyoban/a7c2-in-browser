set -e
mkdir -p /mnt/sony /setting /tmp/fonts
mount -t ext4 -o ro /dev/wda /mnt/sony
mount -t ext4 -o ro /dev/wdb /mnt/sony/usr
cp /host/libosal_uipc.so /tmp/libosal_uipc.so
cp /host/libsony_preload.so /tmp/libsony_preload.so
cp /host/Backup.bin /tmp/Backup.bin
cp /host/Backup.bin /setting/Backup.bin
cp /host/libIMDB.so /tmp/libIMDB.so
mount --bind /tmp/libosal_uipc.so /mnt/sony/usr/lib/libosal_uipc.so
mount --bind /tmp/libIMDB.so /mnt/sony/usr/lib/libIMDB.so
cp /host/DmmCfg.bin /setting/DmmCfg.bin 2>/dev/null || true
cp /host/ulogio.bin /setting/ulogio.bin 2>/dev/null || true
printf 'grm_ma 16384 0 - Live 0x0000000000000000\ndmm 16384 0 - Live 0x0000000000000000\nupm 16384 0 - Live 0x0000000000000000\n' > /tmp/fake_proc_modules
cp /mnt/sony/usr/share/app/fontlist.dat /tmp/TEXTRM_FONT_LIST 2>/dev/null || : > /tmp/TEXTRM_FONT_LIST
mkdir -p /tmp/images
for f in /mnt/sony/usr/share/app/*; do ln -sfn "/usr/share/app/${f##*/}" "/tmp/images/${f##*/}"; done
cp /host/MYingHeiC-GB18030-SJ_wIcon.ltt /tmp/images/MYingHeiC-GB18030-SJ_wIcon.ltt 2>/dev/null || true
cp /host/MYingHeiC-Big5-SJ_wIcon.ltt /tmp/images/MYingHeiC-Big5-SJ_wIcon.ltt 2>/dev/null || true
mkdir -p /mnt/sony/tmp /mnt/sony/setting /mnt/sony/dev /mnt/sony/proc /mnt/sony/sys
mount --bind /tmp /mnt/sony/tmp
mkdir -p /mnt/sony/tmp/keybus
mount --bind /host /mnt/sony/tmp/keybus
mkdir -p /mnt/sony/tmp/sdcard
mount --bind /card /mnt/sony/tmp/sdcard
mount --bind /setting /mnt/sony/setting
mount --bind /dev /mnt/sony/dev
mount --bind /proc /mnt/sony/proc
mount --bind /sys /mnt/sony/sys
chroot /mnt/sony /bin/sh -c 'LD_PRELOAD=/tmp/libsony_preload.so /usr/bin/im.elf target=qemu bootall > /tmp/im_live.log 2>&1 &'
