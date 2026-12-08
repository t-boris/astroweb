---
type: feature
id: birth-sky-to-natal-wheel
title: Birth sky to natal wheel
status: implementing
owner: Boris Tsekinovsky
created: 2026-12-07
provenance: Created by an AI agent through MarkView from Выбрано владельцем в чате. Идея №1 «Небо в минуту, когда вы родились».
understanding:
  Problem: known
  Target Users: known
  Primary Workflow: known
  Permissions: known
  Failure Scenarios: known
  Data Model: known
  Notifications: n/a
  Security: known
  Analytics: n/a
  Dependencies: known
  Acceptance Criteria: known
schema: 1
related: natal-chart-parity-and-verification
understanding_notes:
  Problem: Идея связывает натальный круг с небом в момент рождения через горизонт, планеты и Асцендент.
  Target Users: Черновик REQ-001 описывает сценарий для пользователя, открывающего карту профиля с известным временем рождения.
  Primary Workflow: Владелец выбрал обе половины неба с первого кадра. Идея задаёт переход к кругу одним жестом и возврат к восточному горизонту по нажатию на ASC. Анимация ко дню рождения упомянута как возможное применение.
  Permissions: Существующий расчёт карты проверяет доступ к профилю. [getChart.ts](/Users/boris/github.com/astroweb/functions/src/api/getChart.ts:68)
  Failure Scenarios: При неизвестном времени действующий круг показывает оценки на местный полдень без осей. Для этого случая в REQ-001 принят предложенный в обзоре вариант, при котором доступен обычный круг. [Инвентарь круга](/Users/boris/github.com/astroweb/docs/verification/natal-chart-wheel-inventory.md:41)
  Data Model: Контекст карты уже содержит момент в UTC и координаты расчёта. REQ-001 привязывает оба вида к координатам рождения. [chart.ts](/Users/boris/github.com/astroweb/functions/src/astro/chart.ts:134)
  Notifications: Сценарий проходит внутри карты.
  Security: Данные рождения уже используются в расчёте с проверкой доступа к профилю. Новый вид использует данные той же карты. [getChart.ts](/Users/boris/github.com/astroweb/functions/src/api/getChart.ts:68)
  Analytics: В описании функции метрики и события не заданы.
  Dependencies: В проекте есть натальный круг и расчёт планет через Swiss Ephemeris. Вид местного неба в проверенном коде не найден. [ephemeris.ts](/Users/boris/github.com/astroweb/functions/src/astro/ephemeris.ts:26)
  Acceptance Criteria: REQ-001 покрывает начальный вид, переход, узнаваемость планеты, возврат по ASC и случай неизвестного времени. В Whole Sign действующий круг уже рисует ASC по его собственной долготе. [Инвентарь круга](/Users/boris/github.com/astroweb/docs/verification/natal-chart-wheel-inventory.md:27)
questions_left: 0
issues: [55]
---

# Birth sky to natal wheel

## Idea

Человек открывает небо над местом рождения в момент рождения и одним жестом поворачивает его в знакомый натальный круг. Горизонт переходит в ось карты, а планеты сохраняют идентичность при смене проекции. Нажатие на Асцендент открывает сведения о нём и его аспектах независимо от того, как был открыт натальный круг. Если время рождения известно и вид неба доступен, в подсказке Асцендента появляется кнопка «Show in sky». Она переводит камеру к восточному горизонту и выделяет точку, где эклиптика пересекала его в момент рождения, согласно рассчитанному Асценденту. Возможное применение перехода — персональная анимация ко дню рождения.

## Problem

## Scope
