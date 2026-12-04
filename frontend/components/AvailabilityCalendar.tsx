"use client";

import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Check, X } from "lucide-react";

interface BookedRange {
  start_date: string;
  end_date: string;
}

interface AvailabilityCalendarProps {
  bookedRanges: BookedRange[];
  quantity?: number;
  startDate: string;
  endDate: string;
  onSelectDate: (start: string, end: string) => void;
}

export function AvailabilityCalendar({
  bookedRanges = [],
  quantity = 1,
  startDate,
  endDate,
  onSelectDate,
}: AvailabilityCalendarProps) {
  const [currentMonth, setCurrentMonth] = useState(() => {
    const d = startDate ? new Date(startDate) : new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const nextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  const prevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const daysInMonth = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 is Sunday
    const totalDays = new Date(year, month + 1, 0).getDate();

    const days: Array<{ dateStr: string; dayNum: number; isCurrentMonth: boolean }> = [];

    // Prefix empty/prev-month padding
    const prevMonthTotalDays = new Date(year, month, 0).getDate();
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const d = prevMonthTotalDays - i;
      const m = month === 0 ? 12 : month;
      const y = month === 0 ? year - 1 : year;
      days.push({
        dateStr: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        dayNum: d,
        isCurrentMonth: false,
      });
    }

    // Current month days
    for (let d = 1; d <= totalDays; d++) {
      days.push({
        dateStr: `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        dayNum: d,
        isCurrentMonth: true,
      });
    }

    // Trailing days padding to 35 or 42 slots
    const remaining = (7 - (days.length % 7)) % 7;
    for (let d = 1; d <= remaining; d++) {
      const m = month + 2 > 12 ? 1 : month + 2;
      const y = month + 2 > 12 ? year + 1 : year;
      days.push({
        dateStr: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
        dayNum: d,
        isCurrentMonth: false,
      });
    }

    return days;
  }, [currentMonth]);

  // Count active bookings on any given date to check multi-unit collision
  const getAvailabilityStatus = (dateStr: string) => {
    const todayStr = new Date().toISOString().split("T")[0];
    if (dateStr < todayStr) return "past";

    let overlapCount = 0;
    for (const range of bookedRanges) {
      const start = String(range.start_date).slice(0, 10);
      const end = String(range.end_date).slice(0, 10);
      if (dateStr >= start && dateStr <= end) {
        overlapCount++;
      }
    }

    if (overlapCount >= quantity) {
      return "booked";
    } else if (overlapCount > 0) {
      return "partially_available";
    }
    return "available";
  };

  const handleDayClick = (dateStr: string) => {
    const status = getAvailabilityStatus(dateStr);
    if (status === "past" || status === "booked") return;

    if (!startDate || (startDate && endDate)) {
      // Start new selection range
      onSelectDate(dateStr, "");
    } else if (startDate && !endDate) {
      if (dateStr < startDate) {
        onSelectDate(dateStr, "");
      } else {
        // Verify no fully booked dates in interval
        let current = new Date(startDate);
        const end = new Date(dateStr);
        let conflict = false;

        while (current <= end) {
          const str = current.toISOString().split("T")[0];
          if (getAvailabilityStatus(str) === "booked") {
            conflict = true;
            break;
          }
          current.setDate(current.getDate() + 1);
        }

        if (conflict) {
          alert("Selected rental interval crosses an already fully booked date. Please choose open dates.");
          return;
        }

        onSelectDate(startDate, dateStr);
      }
    }
  };

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <CalendarIcon className="w-4 h-4 text-brand-700" />
          <h4 className="text-sm font-bold text-slate-900">
            {monthNames[currentMonth.getMonth()]} {currentMonth.getFullYear()}
          </h4>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={prevMonth}
            className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 transition-colors"
            title="Previous month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={nextMonth}
            className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 transition-colors"
            title="Next month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400 mb-1">
        <span>Su</span><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span>
      </div>

      {/* Days grid */}
      <div className="grid grid-cols-7 gap-1">
        {daysInMonth.map((d, i) => {
          const status = getAvailabilityStatus(d.dateStr);
          const isSelectedStart = startDate === d.dateStr;
          const isSelectedEnd = endDate === d.dateStr;
          const isInSelectedRange = startDate && endDate && d.dateStr > startDate && d.dateStr < endDate;

          let btnClass = "text-slate-700 hover:bg-slate-100";
          if (!d.isCurrentMonth) {
            btnClass = "text-slate-300 opacity-40";
          } else if (status === "past") {
            btnClass = "text-slate-300 cursor-not-allowed line-through";
          } else if (status === "booked") {
            btnClass = "bg-rose-50 text-rose-400 cursor-not-allowed font-medium line-through";
          } else if (status === "partially_available") {
            btnClass = "bg-amber-50 text-amber-800 font-medium hover:bg-amber-100";
          }

          if (isSelectedStart || isSelectedEnd) {
            btnClass = "bg-brand-700 text-white font-bold shadow-xs hover:bg-brand-800";
          } else if (isInSelectedRange) {
            btnClass = "bg-brand-50 text-brand-900 font-semibold";
          }

          return (
            <button
              key={i}
              type="button"
              disabled={status === "past" || status === "booked"}
              onClick={() => handleDayClick(d.dateStr)}
              className={`h-8 w-full rounded-lg text-xs flex items-center justify-center transition-colors ${btnClass}`}
            >
              {d.dayNum}
            </button>
          );
        })}
      </div>

      {/* Legend */}
      <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Available
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-400 inline-block" /> Fully Booked
        </span>
        {quantity > 1 && (
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" /> Units Available ({quantity} max)
          </span>
        )}
        <span className="flex items-center gap-1 ml-auto font-mono text-[10px]">
          {startDate ? (endDate ? `${startDate} → ${endDate}` : `Start: ${startDate}`) : "Click dates to select"}
        </span>
      </div>
    </div>
  );
}
