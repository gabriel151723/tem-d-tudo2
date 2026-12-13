import test from 'node:test';
import assert from 'node:assert/strict';
import { getBusinessHoursStatus } from './businessHours';

test('getBusinessHoursStatus identifica corretamente atendimento aberto e fora do horário (Brasília UTC-3)', () => {
  // Quarta-feira 10:30 BRT = 13:30 UTC
  const wednesdayMorning = getBusinessHoursStatus(new Date('2026-06-10T13:30:00Z'));
  assert.equal(wednesdayMorning.isOpen, true);
  assert.match(wednesdayMorning.label, /em atendimento agora/i);

  // Quarta-feira 07:15 BRT = 10:15 UTC (antes de abrir)
  const wednesdayEarly = getBusinessHoursStatus(new Date('2026-06-10T10:15:00Z'));
  assert.equal(wednesdayEarly.isOpen, false);
  assert.match(wednesdayEarly.detail, /hoje às 08:00/i);

  // Quarta-feira 19:00 BRT = 22:00 UTC (após encerrar)
  const wednesdayNight = getBusinessHoursStatus(new Date('2026-06-10T22:00:00Z'));
  assert.equal(wednesdayNight.isOpen, false);
  assert.match(wednesdayNight.detail, /amanhã às 08:00/i);

  // Sexta-feira 19:00 BRT = 22:00 UTC (retorna segunda)
  const fridayNight = getBusinessHoursStatus(new Date('2026-06-12T22:00:00Z'));
  assert.equal(fridayNight.isOpen, false);
  assert.match(fridayNight.detail, /segunda-feira às 08:00/i);

  // Sábado 11:00 BRT = 14:00 UTC (retorna segunda)
  const saturday = getBusinessHoursStatus(new Date('2026-06-13T14:00:00Z'));
  assert.equal(saturday.isOpen, false);
  assert.match(saturday.detail, /segunda-feira às 08:00/i);
});
