# Discussion — Personal turning points and transit journal

### Answer to Q-001 · 2026-12-07

Записи относятся к одному личному дневнику или у каждого профиля свой дневник?

A. Отдельный дневник для каждого профиля.

### Answer to Q-002 · 2026-12-07

Что должен показывать транзит на шкале: дату точного аспекта, весь период его активности или оба ориентира?

A. Отдельные даты, когда аспект становится точным.

### Answer to Q-003 · 2026-12-07

Должен ли вопрос для ретроспективы учитывать содержание заметки о событии?

B. Вопрос подбирается по содержанию заметки. Если контекста мало, показывается универсальный вопрос.

### Answer to Q-004 · 2026-12-07

Может ли владелец профиля вести дневник до входа в аккаунт?

A. Дневник доступен владельцу профиля после входа в аккаунт.

### AI updated the requirements · 2026-12-07

DEC-011 written into REQ-002.

### AI updated the requirements · 2026-12-07

DEC-012, DEC-013, DEC-014 written into REQ-001, REQ-002.

### Answer to Q-005 · 2026-12-08

Which transiting bodies, aspects and natal targets does the journal's transit layer support?

C. Transiting Sun through Pluto including the Moon; 5 major aspects to natal Sun…Pluto, ASC and MC.

### Answer to Q-006 · 2026-12-08

Does a note-tailored reflection question cost stars, and is it limited?

A. Free. The tailored question is stored with the entry so the same note text is never sent twice; at most 20 tailoring requests per account per day, after which the general question is shown.

### Answer to Q-007 · 2026-12-08

Where does the journal open for the selected profile?

A. A new Journal tab on the profile page (?tab=journal).

### Agent · 2026-12-08

Implementation start (2026-12-08). The owner answered three open points in the session: Q-005 → C, all ten transiting bodies including the Moon, five major aspects to natal Sun…Pluto + ASC/MC (DEC-015, written into REQ-002, replacing its open specification detail); Q-006 → A, tailoring is free, stored per entry, at most 20 requests per account per day (DEC-016, REQ-001); Q-007 → A, the journal is a profile tab ?tab=journal (DEC-017, REQ-001). Proposed for the owner's acceptance: DEC-018 (journal created on the owner's first open, stores that device's time zone) and DEC-019 (3-word context threshold, server-side binding of the confirmation to the entry, the exact text and the named provider). GitHub issue #59 tracks the work on branch feat/turning-points-journal.

### Answer to Q-008 · 2026-12-08

May the note-sharing dialog name the AI provider and model, given that AI settings are visible only to the admin?

B. Show neither company nor model: the dialog says the note goes to an external AI service. AI settings are shown only to the admin.

### Answer to Q-009 · 2026-12-08

Should the transit layer show only exact-aspect dates, or also the period during which each aspect is active?

B. Show the active interval of each aspect with a marker of its exact date inside it (replaces DEC-003).

### Answer to Q-010 · 2026-12-08

How should the place affect the transit calendar?

B. Take the relocation into account: when a relocation place is on in the Places tab, aspects to ASC and MC use the relocated chart.

### Answer to Q-011 · 2026-12-08

Which orb defines the active interval of a transit?

B. 1° for the fast bodies (Sun, Moon, Mercury, Venus, Mars) and 2° for the slow ones (Jupiter, Saturn, Uranus, Neptune, Pluto).

### Answer to Q-012 · 2026-12-08

How does the year view show active intervals?

A. Year view: bars for the Jupiter–Pluto intervals plus the exact-count markers as before; short intervals only in the week view.

### Answer to Q-013 · 2026-12-08

What counts as a coincidence between an event and a transit once intervals exist?

A. The shared-date highlight stays for exact dates only; the event's block lists the exact transits of its date and, separately, the intervals active on that date.

### Answer to Q-014 · 2026-12-08

Where does the journal take the relocation place for ASC and MC from?

If the profile has a new place of residence, use it, and keep it in the database. (The profile already stores it in Firestore: relocationEnabled, currentPlace, currentLat, currentLng, set in the Places tab; the server reads it from there, so every device shows the same calendar.)

### Claude Code · 2026-12-08

Delivered DEC-021..DEC-025 (REQ-002 AC15–AC19) in PR #63, merged as e940321. CI was green on both checks. Deploy run 47995763264 succeeded, and the live bundle index-BL9NdIkg.js serves 2.38.0.

Automated checks:
- functions: 699 tests pass, including the interval boundaries.
  - The separation equals the orb at each boundary to 9e-8°.
  - The orbs are 1° for the Sun to Mars and 2° for Jupiter to Pluto.
  - A real Pluto retrograde loop is one interval with three exacts.
  - Ids are stable across ranges.
  - Relocation changes only ASC/MC; this is checked against an independently built relocated chart, and nothing is taken from the client.
- web: 564 tests pass.

Live on the owner's demo profile (read-only, except for one temporary event, since deleted):
- The 365 exact-count markers and 1,681 passes are unchanged.
- The year view has 34 Jupiter–Pluto bars and no faster bodies. For example, Neptune conjunct natal Mercury runs Feb 27, 2025 – Apr 18, 2026 with three exacts in one period, and carries the began-before indicator.
- A bar starts and ends exactly on its day columns, and its exact diamond sits on the right column (Δ0 px).
- The details card shows the full span (it started in 2025), orb 2° and the exact moment.
- The week of Mar 2–8 shows 31 period bars in 11 rows, all aligned (0 misaligned). 6 began before the week and 4 continue after it. All 27 exact diamonds sit on their dates' columns.
- An event on Mar 3 lists 6 exact transits and, separately, 9 active periods with their dates, as a non-causal reflection prompt.
- The angles line names the birthplace; relocation is off on this profile, and switching it on would write to the profile.
- The second demo chart shows 40 different bars.
- RU texts render with no raw keys. The console shows no errors.

Known trade-off: a year of transits is 1.05 MB of JSON (143 KB gzipped), because every short lunar period is included.
