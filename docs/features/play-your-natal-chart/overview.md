---
type: feature
id: play-your-natal-chart
title: Play your natal chart
status: verified
owner: Boris Tsekinovsky
created: 2026-12-07
provenance: Created by an AI agent through MarkView from Выбрано владельцем в чате. Идея №4 «Сыграй свою карту».
understanding:
  Problem: known
  Target Users: known
  Primary Workflow: known
  Permissions: known
  Failure Scenarios: partial
  Data Model: known
  Notifications: n/a
  Security: known
  Analytics: n/a
  Dependencies: known
  Acceptance Criteria: known
schema: 1
understanding_notes:
  Problem: "Из идеи ясна цель: дать пользователю услышать свою карту и две карты вместе."
  Target Users: Слушатель с доступом к карте и получатель аудиофайла.
  Primary Workflow: Определены проигрывание круга, акценты аспектов, соло, возврат к ансамблю, дуэт, предпрослушивание и передача фрагмента.
  Permissions: Проект проверяет доступ к карте по владельцу профиля. Получателю аудиофайла вход не нужен. [Проверка доступа](/Users/boris/github.com/astroweb/functions/src/api/getChart.ts:69) · [Правило владения](/Users/boris/github.com/astroweb/functions/src/services/owner.ts:39)
  Failure Scenarios: При неизвестном времени рождения круг уже помечает положения как оценки на местный полдень. Обработку сбоев звука и подготовки файла можно определить при реализации. [Инвентаризация круга](/Users/boris/github.com/astroweb/docs/verification/natal-chart-wheel-inventory.md:41)
  Data Model: Долготы и рассчитанные аспекты уже есть в данных карты. Для выбора озвучиваемых аспектов предполагается использовать существующие фильтры круга. [Модель круга](/Users/boris/github.com/astroweb/web/src/components/chart/wheelModel.ts:33) · [Фильтры](/Users/boris/github.com/astroweb/docs/verification/natal-chart-wheel-inventory.md:39)
  Notifications: Пользователь сам передаёт аудиофайл.
  Security: Доступ к исходным картам регулируется правилами профиля. Переданный аудиофайл можно переслать дальше.
  Analytics: В заявленном сценарии нет требований к аналитике.
  Dependencies: Расчёт карты, круг, фильтры и выгрузка изображений уже есть. Способ воспроизведения и подготовки аудио определяется при реализации. [Выгрузка в профиле](/Users/boris/github.com/astroweb/web/src/components/chart/__tests__/profileChart.test.tsx:224)
  Acceptance Criteria: В обоих требованиях теперь описано, что должен услышать слушатель и как получатель воспроизведёт 15-секундный фрагмент.
questions_left: 0
issues: [45, 62]
---

# Play your natal chart

## Idea

Натальный круг становится музыкальным инструментом. Луч проходит по кругу, и момент вступления планеты определяется угловым расстоянием от начальной точки её круга в направлении движения луча. В дуэте оба луча стартуют одновременно с левого края своих кругов и движутся с одинаковой угловой скоростью. Каждой планете соответствует тембр, а выбранные аспекты связывают голоса в пары. Можно послушать отдельную планету, вернуться к ансамблю и совместить две карты в дуэт. Одна карта при одних музыкальных настройках воспроизводит одну мелодию. Короткий 15-секундный фрагмент дуэта можно передать другому человеку.

## Problem

## Scope
