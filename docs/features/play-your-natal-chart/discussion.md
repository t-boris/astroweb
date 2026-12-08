# Discussion — Play your natal chart

### Answer to Q-001 · 2026-12-07

Как слушатель должен услышать связь двух планет по выбранному аспекту?

A. При вступлении второй планеты оба тембра на мгновение звучат вместе.

### Answer to Q-002 · 2026-12-07

Что должен получить человек, которому отправили фрагмент дуэта?

A. Получатель получает самостоятельное аудиовложение на 15 секунд.

### AI updated the requirements · 2026-12-07

DEC-001, DEC-002 written into REQ-002.

### AI updated the requirements · 2026-12-07

DEC-003 written into REQ-002.

### Boris Tsekinovsky · 2026-12-07

Кстати совместимомьб можно тоже выбирать второго из профилей

### AI · 2026-12-07

Да, в разделе совместимости вторую карту тоже можно будет выбрать из доступных сохранённых профилей. Это отдельное решение для совместимости.

Правильно понимаю, что выбор из профилей нужен как дополнительный вариант и текущий способ выбора второй карты сохраняется?

### AI updated the requirements · 2026-12-07

DEC-004 written into REQ-002, the overview.

### AI updated the requirements · 2026-12-07

DEC-005 written into REQ-002.

### AI updated the requirements · 2026-12-07

DEC-007 written into REQ-001.

### AI updated the requirements · 2026-12-07

DEC-008 written into REQ-002.

### Answer to Q-003 · 2026-12-08

How long is the shared duet audio, and does the 15-second preview stay?

A. Share all 24 seconds of the duet; remove the 15-second preview.

### Claude Code · 2026-12-08

DEC-009 (REQ-002 AC15–AC18) delivered in PR #63 (merge e9403212), CI green, deploy run 47995763264 succeeded, live v2.38.0.

Automated tests:
- chart-core: 168.
- web duet tests:
  - The shared WAV equals full playback sample for sample over the whole 24 s, including the 120 ms end fade. It is 4,233,644 bytes at 44.1 kHz 16-bit stereo.
  - All 92 accents occur at the same times as in playback; 33 of them come after 0:15.
  - No preview control or excerpt band is rendered in EN or RU.
  - The file name and texts contain no "15".

Live on the Chart tab, checked without pressing Play or Share:
- The duet offers only Play duet, Stop and Share duet audio, and the timeline reads 0:00 / 0:24.
- There is no preview button or 0:00–0:15 mark.
- The live bundle contains natal-duet.wav and none of the old 15-second strings.
- The live EN and RU locales read "Share duet audio" / «Поделиться аудио дуэта», with no "15" left in the duet texts.
