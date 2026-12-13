export interface BusinessHoursStatus {
  isOpen: boolean;
  label: string;
  detail: string;
  scheduleSummary: string;
}

const BUSINESS_TIMEZONE = 'America/Sao_Paulo';
const OPEN_HOUR = 8;
const CLOSE_HOUR = 18;
const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function getBrasiliaClockParts(date: Date): {
  weekday: number;
  hour: number;
  minute: number;
} {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIMEZONE,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(date);
    const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hourStr = parts.find((p) => p.type === 'hour')?.value || '12';
    const minuteStr = parts.find((p) => p.type === 'minute')?.value || '0';
    const parsedHour = Number.parseInt(hourStr, 10);
    const parsedMinute = Number.parseInt(minuteStr, 10);

    return {
      weekday: WEEKDAY_INDEX[weekdayStr] ?? date.getDay(),
      hour: Number.isFinite(parsedHour) ? parsedHour % 24 : date.getHours(),
      minute: Number.isFinite(parsedMinute) ? parsedMinute : date.getMinutes(),
    };
  } catch {
    return {
      weekday: date.getDay(),
      hour: date.getHours(),
      minute: date.getMinutes(),
    };
  }
}

export function getBusinessHoursStatus(now: Date = new Date()): BusinessHoursStatus {
  const { weekday, hour, minute } = getBrasiliaClockParts(now);
  const isWeekday = weekday >= 1 && weekday <= 5;
  const totalMinutes = hour * 60 + minute;
  const isWithinHours =
    totalMinutes >= OPEN_HOUR * 60 && totalMinutes < CLOSE_HOUR * 60;
  const isOpen = isWeekday && isWithinHours;

  const scheduleSummary = 'Segunda a Sexta, das 08:00 às 18:00';

  if (isOpen) {
    const closingSoon = totalMinutes >= (CLOSE_HOUR - 1) * 60;
    return {
      isOpen: true,
      label: 'Equipe em atendimento agora',
      detail: closingSoon
        ? 'Atendimento hoje até às 18:00 (horário de Brasília).'
        : 'Retorno rápido no WhatsApp · Seg a Sex, 08:00 às 18:00.',
      scheduleSummary,
    };
  }

  let nextReturn = 'próximo dia útil às 08:00';
  if (isWeekday && totalMinutes < OPEN_HOUR * 60) {
    nextReturn = 'hoje às 08:00';
  } else if (weekday >= 1 && weekday <= 4 && totalMinutes >= CLOSE_HOUR * 60) {
    nextReturn = 'amanhã às 08:00';
  } else {
    nextReturn = 'segunda-feira às 08:00';
  }

  return {
    isOpen: false,
    label: 'Fora do horário comercial',
    detail: `Retornamos ${nextReturn} — envie seu pedido pelo formulário para priorizar sua cotação.`,
    scheduleSummary,
  };
}
