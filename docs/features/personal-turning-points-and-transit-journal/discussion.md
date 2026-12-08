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
