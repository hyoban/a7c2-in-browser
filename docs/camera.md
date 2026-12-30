# Camera controls and firmware behavior

This guide covers the [browser demo](https://a7c2.hyoban.cc) and local builds with ILCE-7CM2 firmware 2.01. See [local setup](firmware.md) for the required files.

## Model controls

Use Power on (开机) in the toolbar or tap the LCD to start the firmware. Use the camera buttons and rear wheel, or press M, the arrow keys and Enter to navigate. Space takes a photo. Tap the sides of the LCD to browse photos and the center to exit playback.

LCD gestures in live view, Fn, menus, index and calendar use firmware panel events. Setup and media edit confirmations retain key navigation. Switching off stops recording, waits for pending media, then requests UPM shutdown and a final backup flush. Battery removal can interrupt a capture.

Mode and drive switches transmit absolute positions. Dials transmit signed steps, including during menu navigation. Hold the shutter for a half-press, then drag down to shoot. In continuous drive, hold to shoot a burst. Fn, C1 and AF-ON send separate press and release events.

In MF, turning the focus ring changes the simulated focal plane. In DMF, hold a half-press to adjust focus. Neither action moves the physical AF/MF switch. AF-C samples local contrast periodically during a half-press. Focus confirmation and the beep are simulated.

Fn opens the firmware’s own photo or movie grid. Tap a tile on the LCD or use the arrows and center key to edit settings. Press MENU to go back or Fn again to close the grid. If a blank item ignores Enter, the camera opens its built-in guide.

The mounted FE lenses report E-mount and hybrid autofocus support. Use Fn → Focus Area to change the AF bracket. In movie mode, Fn → Focus Map displays warm dots in front of the focal plane and cool dots behind it. This preview uses the virtual scene's depth layers and stays out of saved media. Webcam input supplies no depth data.

In White Balance, tap the right arrow to fine-tune the color shift. In Creative Look, tap the parameter strip, select a parameter and adjust it with + or −.

The guest accessory bridge receives the current focal length, focus control state, battery, USB, LCD pose and port connections. It returns display and audio routes to the model. The routes emulate the hardware. Battery drain and USB charging are calculated in the browser. The clock service uses host local time.

Open SD for media and Settings (设置) for webcam input, the level and firmware backups. The virtual USB cable enables card browsing and charging. HDMI mirrors the LCD in the port panel. Plug in virtual headphones to enable playback sound. Microphone recording requires a separate opt-in and browser permission. Unplugging or powering off releases the microphone.

The LCD shows the firmware display as you unfold it to the side and swivel it into the selfie position.

Selecting a part leaves its mechanism unchanged. Open the SD cover and tap the card to eject it. Long-press the ejected card to remove it before closing the cover. Tap the empty slot to put it back.

Select a labelled part on the model or use the parts menu (零件) to open its card. Close the card for an unobstructed view. The lens menu (镜头) also controls filters and hoods. The view menu (视角) holds camera angles, zoom, the folding LCD and the exploded view. The appearance menu (外观) switches between line art and studio lighting.

The address bar always describes the current scene, so you can copy it to share the open part, camera angle, lens, finish and exploded view. For example, `/?part=lcd&look=lineart` opens the LCD card in line art. The browser’s back button returns to the previous part. Settings, photos and the firmware screen are never part of the link.

The interface starts in the first supported language in your browser’s list, or in English. The button in the header switches between English and Chinese, and the browser remembers that choice. It does not change the language of the camera firmware. The page and the 3D scene follow the system’s light or dark appearance.

Drag the aperture, focus, and zoom rings on compatible lenses, or drag their labels horizontally or vertically. Inspect the rear mount, iris, and optical groups in the model view. Lens curvatures and internal travel are illustrative.

The LCD and electronic viewfinder retain color in both line-art and studio modes.

Slide off the shoe cap, move the power switch or detach the lens to inspect the sensor. Use the exploded view (分解机身) to see how parts fit together.

## Setup and saved settings

On first boot, use the arrow keys and Enter to complete setup. At the Creators’ App prompt, press C2 on the model or Delete / Backspace on the keyboard to continue on the camera.

Close the final notice and acknowledge the touch guide to enter live view. The browser remembers wizard completion and guide dismissal separately alongside the backup. An interrupted wizard remains available on the next boot. These browser flags are separate from exported `Backup.bin` files.

Supports exporting/importing `2,390,264 B` `Backup.bin` and one-click Factory NVRAM Reset.

## Lens, exposure and audio

Real CP type-6 telemetry (`0x2054` sensor format, `0x2044` lens, `0x201b` aperture, `0x200e` shutter, `0x2036` ISO) updated live from UI dials & 3D controls.

The camera starts with the `FE 20-70mm F4 G` at 20 mm and F4. Select the lens to switch to the `FE 40mm F2.5 G`, `FE 24-70mm F2.8 GM II`, or `FE 50mm F1.4 GM`.

The browser renders the virtual scene or optional webcam input, focus, depth of field, exposure, level and sounds. A photo requires live view, a virtual card and matching half-press and full-press events after appFw input conversion. The guest dispatch result, browser exposure and Fsys acknowledgements are separate. The imaging processor and final release decision remain simulated.

With Audio Signal(Start/End) enabled, firmware 2.01 requests its startup sound through CP command `0x032b` (slot 20). Rebuild the shims to play the local `SysSound.bin` slice in Web Audio. The bridge honors CP routing and slot volume. The 48 kHz rate and gain curve are approximations. Shutdown playback has not been observed. Focus confirmation still uses a synthesized tone gated by Audio Signal(Shooting), silent mode and focus mode.

Select 设置 → 固件与备份 → 导出操作记录 to export the latest 256 events. The trace includes keybus sequence numbers, queue delivery, converted events, screen changes, BK4 settings, device state and Fsys results. Each converted key reports the CP release inhibit mask. The export also includes sampled counts for fixed power queries and unhandled synchronous services. The virtual CP tracks set, clear and query requests, but the mask alone cannot establish capture permission.

The [a7c2-qemu virtual sensor](https://github.com/chocotan/a7c2-qemu/tree/ce18ff7c89ee822e7b3f1c9e7772df57c714bffa/report/virtual-sensor) inspired the common scene used for live view and capture. The browser maps both studio and webcam frames onto a centered 3:2 sensor. A 20–70 mm zoom changes image scale by 3.5×. Metering and AF sample the image before display overlays. Touch focus and playback magnification use coordinates within the visible image.

The v2.01 APS-C S35 selector (BK4 section `0x2cf`, field `0x284`) uses On, Auto and Off values 0, 1 and 2. On applies a [1.5× crop](https://helpguide.sony.net/ilc/2360/v1/en/contents/0414_apsc_shooting.html). Auto uses full frame for the available FE lenses. The encoder follows [Sony’s image size table](https://helpguide.sony.net/ilc/2360/v1/en/contents/0404M_jpeg_image_size.html), including aligned edges. The virtual CP reports the active sensor format at startup and on changes. With full frame and 3:2 selected, firmware 2.01 offers L (33M, 7008 × 4672) and updates its remaining shot estimate.

The top dial and menu share firmware exposure compensation (BK4 field `0x33e`). The browser reads the resulting third or half stops and includes the signed bias and 35 mm equivalent focal length in JPEG EXIF.

Image size, aspect ratio, quality, format, focus and ISO use observed fields in the v2.01 backup. Select RAW or RAW & JPEG, then choose Uncompressed, Compressed or Lossless Compressed L/M/S. At full frame, uncompressed files use about 65.5 MB and compressed files about 32.8 MB. Lossless size varies with scene detail. L, M and S record 7008 × 4672, 4608 × 3072 and 3504 × 2336 respectively. APS-C caps RAW at 4608 × 3072.

## Capture and storage

The browser samples the same exposure as the JPEG before white balance and Creative Look. It linearizes 8-bit input into 14-bit GRBG samples without adding sensor precision. The ARM64 shim compresses the samples. For JPEG, HEIF, RAW and both RAW pairs, Sony’s Capture and RecordStill workers assemble the files and write them asynchronously through Fsys. See [RAW recording](architecture.md#raw-recording-on-firmware-201) for the remaining hardware dependencies.

HEIF supports 10-bit 4:2:0 and 4:2:2 as selected in the [JPEG/HEIF Switch menu](https://helpguide.sony.net/ilc/2360/v1/en/contents/201h_jpeg_heif_switch.html). A browser worker encodes the main image and thumbnail. Sony HEIFLib assembles the full-resolution HIF from up to four tiles. The virtual source remains 8-bit SDR. Encoding adds no sensor precision or HLG capture. If the encoder is unavailable, the camera saves JPEG and displays a notice.

White balance shifts, Creative Look adjustments and metering approximate the selected 2.01 settings. Long exposures average up to 12 samples. Sony’s JPEG and HEIF writers populate EXIF with exposure settings and lens data when attached. Silent mode suppresses shutter and AF sounds. The no-lens release setting, single and burst self-timers and continuous drive affect the virtual shutter. Press the shutter again or the left side of the wheel to [stop the countdown](https://helpguide.sony.net/ilc/2360/v1/en/contents/0407_drivemode_selftimer.html). MENU also cancels it here. The browser times the exposure. A 2.01 two-second self-timer trace with shooting audio enabled showed no CP 0x032b or AP 0x0203 playback request, so countdown beeps are still missing. Burst speed depends on encoding and virtual card throughput.

REC records the browser sensor at 1280×720 for up to 60 seconds. Supported frame rates come from the guest backup. MediaRecorder determines normal movie codecs. S&Q uses WebCodecs VP8 with explicit playback timestamps and no audio. Actual capture rate depends on browser performance. The FAT volume uses short file names including a private WBM alias for WebM. Downloads keep their original names. During movie playback, press the center button or tap the middle of the LCD to pause or resume. The wheel seeks by seconds where the browser supports seeking.

Native captures enter IndexedDB after Fsys readback. Files using the staged SD path enter IndexedDB before the guest writes them. The gallery lists them after Sony Fsys confirms all files in the capture. Open SD → 未写入 to download or retry a failed write, including after reloading if staging succeeded. Files imported while powered off are queued for the next mount.

IndexedDB persists the gallery. At boot, Sony MediaDetect discovers the RM2 slot and the firmware mounts a sparse 512 MiB FAT16 image through its file backend. The bridge copies gallery files from `/tmp/sdcard` through Sony Fsys and mirrors deletions. The image is rebuilt each boot. Confirmed still removals and FAT protection changes propagate to IndexedDB. Protected photos survive gallery cleanup and regain their read-only attribute when the card is rebuilt. Press C2 on the format confirmation screen to switch between quick and complete format. Both run Sony unmount, Fsys format and remount on the virtual slot. This does not securely erase browser storage. A successful format clears the matching gallery, including protected files.

The native rating editor supports single JPEG and HEIF images from OFF to five stars. The bridge matches the selected SIDB record and stores ratings in IndexedDB for playback after a restart. The SD panel can rate a selection in the browser. On subsequent reads the bridge restores the rating to the matching SIDB record. The gallery reads and writes standard JPEG XMP ratings on import and download. HEIF file contents are unchanged.

Firmware 2.01 requests real-time priorities above the guest's supported range for several media workers. The preload bridge maps those priorities to 80 so Sony MPR can load the card, build its SIDB database and calculate the remaining-shot count. MediaMount sees the RM2 slot even when it boots empty. Insertion triggers a native mount and index load. The bridge requests another scan after copying each batch of gallery changes.

## Playback and editing

PLAY enters the camera's playback screens. For matching `100MSDCF/DSCnnnnn.JPG`, `.HIF` and `.ARW` records, the card worker reads the exact path selected by SIDB through Sony Fsys. The browser decodes the JPEG bytes. For HIF it displays the paired preview saved at capture time. RAW-only playback reads the embedded 960 × 640 JPEG from the ARW. Legacy DNG and movies use the browser gallery. Firmware 2.01 renders the playback OSD, including frame numbers, FAT capture times (two-second precision) and file numbers. DISP cycles through information, histogram and clean views. The browser fills the histogram page with sampled JPEG luminance and RGB data and the saved capture settings. The gallery provides immediate previews and fallback for other media.

In JPEG playback press AF-ON (or +) to magnify. The browser crops the full-resolution JPEG within the native zoom screen, starting at the saved focus point or center. Turn the control wheel (or use +/−) to change magnification, use the arrow keys to pan and press MENU or the center button to exit. The other dials switch stills while retaining the crop.

Press Down during JPEG playback for the native image index. Choose MENU → Playback → Playback Option → Image Index to switch between 9 and 30 images. Use the direction keys or control wheel to select an image, then press the center button to open it. Tap a thumbnail to open it.

Move left onto the date strip and press the center button to open the calendar. Use the month strip on the left to move up or down through months, then move right to select a date. Press the center button to return to the index. Firmware 2.01 chooses the representative JPEG for each day and draws both views. The browser decodes each requested JPEG to 160×120 RGBA4444. The graphics bridge fits it into the native 160×120, 94×70 or 68×56 cache surface.

The SD worker keeps up to 60 decoded JPEG thumbnails in memory (2.2 MiB), shared by both index sizes and the calendar. Firmware still opens each file through Fsys. Replacing or deleting a file invalidates its entry, and removing the card clears the cache.

To protect photos, open MENU → Playback → Selection/Memo → Protect → Multiple Img. Select photos, press MENU and confirm. The adapter runs Sony’s protection sequence and mirrors successful Fsys_Chmod changes.

To delete several photos, open MENU → Playback → Delete → Delete → Multiple Img. Press Down for the index. Press the center button to toggle each checkmark, then MENU to review the count. Cancel is selected by default. In the index, Sony manages the checkmarks and selection. In single-image selection the bridge also checks the tick on screen 0x54. Gallery items are removed only after matching successful Fsys removals.

C2 (Delete) opens Sony’s confirmation dialog. Select Delete with the up arrow and press the center button. The firmware runs its deletion sequence and updates the media index. The browser removes the matching gallery item after Fsys reports a successful removal. Check `[sd]` entries in the guest's `/tmp/im_live.log` for mount, index and playback results.
