// components/dashboard/requests/DueDatePicker.jsx
// Due-date field: a button that opens the shadcn Calendar in a Popover.
//
// `value` / `onChange` use "YYYY-MM-DD" strings ('' = no date), exactly what
// the API takes. The default window matches client requests. Project forms
// supply their own bounds and can use the minimal field style.

'use client'

import { useId, useState } from 'react'
import { CalendarIcon } from 'lucide-react'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { ActionButton, labelClass, pickerPopoverClass, pickerTriggerClass } from './request-ui'
import {
  MAX_DUE_DAYS_AHEAD,
  formatInputDate,
  parseDateInput,
  startOfDay,
  toDateInputValue,
} from './request-format'

const PRESETS = [
  { label: 'Tomorrow', days: 1 },
  { label: 'Next week', days: 7 },
]

const minimalTriggerClass = 'h-10 gap-2 bg-fp-base text-fp-text-primary focus-visible:border-fp-accent focus-visible:ring-fp-accent/50 data-[state=open]:border-fp-border data-[state=open]:ring-0 [&>svg]:order-last'

export default function DueDatePicker({
  id, label, value, onChange, disabled, minDate, maxDate, todayDate, minimal = false,
  triggerRef, invalid, describedBy,
}) {
  const labelId = useId()
  const [open, setOpen] = useState(false)

  const selected = parseDateInput(value)
  const today = parseDateInput(todayDate) ?? startOfDay()
  const earliest = parseDateInput(minDate) ?? today
  const latest = parseDateInput(maxDate) ?? startOfDay(MAX_DUE_DAYS_AHEAD, today)
  const initialDate = selected ?? today

  function choose(next) {
    onChange(next ? toDateInputValue(next) : '')
    setOpen(false)
  }

  return (
    <div>
      <span id={labelId} className={cn(labelClass, minimal && 'text-base font-medium text-sm normal-case tracking-normal')}>
        {label}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            ref={triggerRef}
            disabled={disabled}
            data-invalid={invalid}
            aria-describedby={describedBy}
            // The name is the label plus the shown date, so screen readers hear both.
            aria-labelledby={`${labelId} ${id}`}
            className={cn(pickerTriggerClass, 'flex cursor-pointer items-center data-[invalid=true]:border-fp-danger', minimal && minimalTriggerClass)}
          >
            <CalendarIcon className="h-4 w-4 shrink-0 text-fp-text-secondary" aria-hidden="true" />
            <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-fp-text-secondary')}>
              {selected ? formatInputDate(value) : minimal ? 'Select date' : 'No due date'}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={12}
          className={cn(pickerPopoverClass, 'z-[60] w-auto max-h-(--radix-popover-content-available-height) overflow-y-auto p-0')}
        >
          <Calendar
            mode="single"
            required
            autoFocus
            selected={selected}
            onSelect={choose}
            today={today}
            defaultMonth={initialDate >= earliest ? initialDate : earliest}
            startMonth={earliest}
            endMonth={latest}
            disabled={[{ before: earliest }, { after: latest }]}
            className="p-3 [--cell-size:--spacing(9)]"
            classNames={{
              weekday: 'flex-1 text-[10px] font-semibold uppercase tracking-wider text-fp-text-secondary select-none',
              caption_label: 'text-sm font-semibold text-fp-text-primary select-none',
              disabled: 'text-fp-text-tertiary opacity-60',
              outside: 'text-fp-text-tertiary aria-selected:text-fp-text-tertiary',
            }}
          />
          <div className="flex items-center justify-between gap-2 border-t border-fp-border px-3 py-2">
            <ActionButton variant="ghost" className="h-7 px-2" disabled={!selected} onClick={() => choose(undefined)}>
              Clear
            </ActionButton>
            <div className="flex items-center gap-1">
              {PRESETS.map(({ label: presetLabel, days }) => {
                const date = startOfDay(days, today)
                return (
                  <ActionButton
                    key={presetLabel}
                    variant="ghost"
                    className="h-7 px-2"
                    disabled={date < earliest || date > latest}
                    onClick={() => choose(date)}
                  >
                    {presetLabel}
                  </ActionButton>
                )
              })}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
