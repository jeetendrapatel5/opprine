'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Controller, useController, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { CalendarIcon, X, Loader2 } from 'lucide-react'
import { invoiceCurrencyOptions } from '@/lib/invoice-currencies'
import { getNextInvoiceNumber } from '@/lib/invoice-number'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { formatInputDate, parseDateInput, toDateInputValue } from '@/components/dashboard/requests/request-format'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

const PRIMARY_BUTTON = 'fp-dark-popover cursor-pointer rounded-md bg-fp-accent px-4 text-fp-base hover:bg-fp-accent-hover'
const SECONDARY_BUTTON = 'fp-dark-popover cursor-pointer text-fp-text-secondary hover:text-fp-text-primary'
const CONTROL = 'w-full min-w-0 rounded-md border border-fp-text-secondary/55 bg-fp-surface px-3 py-2 text-base text-fp-text-primary focus-visible:outline-2 focus-visible:outline-fp-accent sm:text-sm'
const FIELD = `${CONTROL} h-10`
const LABEL = 'mb-1 block text-sm font-medium text-fp-text-secondary'
const GENERAL_INVOICE = '__no_milestone__'

const invoiceSchema = z.object({
  projectId: z.string().min(1, 'Select a project'),
  milestoneId: z.string().optional(),
  amount: z.coerce.number().positive('Enter an amount greater than 0'),
  currency: z.string().min(1),
  dueDate: z.string().optional(),
  note: z.string().max(500).optional(),
})

function InvoiceSelect({ id, name, value, onChange, onBlur, triggerRef, options, placeholder, error }) {
  return (
    <Select name={name} value={value} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        ref={triggerRef}
        onBlur={onBlur}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`${FIELD} fp-dark-popover cursor-pointer shadow-none data-[placeholder]:text-fp-text-secondary [&>[data-slot=select-value]]:min-w-0`}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        align="start"
        collisionPadding={12}
        className="fp-dark-popover z-[60] max-h-[min(18rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width) min-w-0 border-fp-text-secondary/25 motion-reduce:animate-none"
      >
        {options.map(({ value, label }) => (
          <SelectItem key={value} value={value} className="min-h-9 cursor-pointer wrap-anywhere">{label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function InvoiceDueDatePicker({ value, onChange, onBlur, triggerRef }) {
  const [open, setOpen] = useState(false)
  const selected = parseDateInput(value)

  function choose(date) {
    onChange(date ? toDateInputValue(date) : '')
    setOpen(false)
  }

  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id="new-invoice-due-date"
          ref={triggerRef}
          onBlur={onBlur}
          type="button"
          variant="outline"
          aria-labelledby="new-invoice-due-date-label new-invoice-due-date"
          className={`${FIELD} fp-dark-popover cursor-pointer justify-between text-left font-normal tabular-nums shadow-none hover:bg-fp-raised hover:text-fp-text-primary`}
        >
          <span className={`truncate ${selected ? '' : 'text-fp-text-secondary'}`}>
            {selected ? formatInputDate(value) : 'Select date'}
          </span>
          <CalendarIcon className="size-4 text-fp-text-secondary" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Due date calendar"
        collisionPadding={12}
        onOpenAutoFocus={(event) => {
          const day = event.currentTarget.querySelector('button[data-day][tabindex="0"]')
          if (day) {
            event.preventDefault()
            day.focus()
          }
        }}
        className="fp-dark-popover fp-scroll z-[60] max-h-(--radix-popover-content-available-height) w-auto overflow-y-auto border-fp-text-secondary/25 p-0 motion-reduce:animate-none"
      >
        <Calendar
          mode="single"
          required
          autoFocus
          selected={selected}
          defaultMonth={selected}
          onSelect={choose}
          classNames={{
            weekday: 'flex-1 text-xs text-fp-text-secondary select-none',
            outside: 'text-fp-text-secondary',
          }}
        />
        <div className="flex justify-end border-t border-fp-border px-3 py-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!selected}
            onClick={() => choose(undefined)}
            className={SECONDARY_BUTTON}
          >
            Clear date
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export default function NewInvoiceModal({ projects, bankCurrency }) {
  const [open, setOpen] = useState(false)
  const [serverError, setServerError] = useState(null)
  const [creationMessage, setCreationMessage] = useState('')
  const router = useRouter()
  const { defaultCurrency, currencies } = invoiceCurrencyOptions(bankCurrency)
  const defaultValues = { projectId: '', milestoneId: '', currency: defaultCurrency, dueDate: '' }

  const {
    control,
    register,
    handleSubmit,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(invoiceSchema),
    defaultValues,
  })

  const { field: projectField } = useController({ name: 'projectId', control })
  const selectedCurrency = useWatch({ control, name: 'currency' })
  const selectedProject = projects.find((project) => project.id === projectField.value)
  const milestones = selectedProject?.milestones ?? []
  const estimatedNumber = selectedProject ? getNextInvoiceNumber(selectedProject._count.invoices) : null

  async function onSubmit(values) {
    setServerError(null)
    try {
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      })
      const invoice = await res.json().catch(() => null)
      if (!res.ok) throw new Error(invoice?.error ?? 'Could not create the invoice. Try again.')
      setCreationMessage(invoice?.number ? `Invoice ${invoice.number} created.` : 'Invoice created.')
      setOpen(false)
      reset(defaultValues)
      router.refresh()
    } catch (err) {
      setServerError(err.message)
    }
  }

  if (projects.length === 0) {
    return (
      <Button type="button" disabled className={PRIMARY_BUTTON}>
        New invoice
      </Button>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        reset(defaultValues)
        setServerError(null)
        if (next) setCreationMessage('')
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" className={PRIMARY_BUTTON}>
          New invoice
        </Button>
      </DialogTrigger>
      <p role="status" className={creationMessage ? 'text-xs text-fp-text-secondary' : 'sr-only'}>
        {creationMessage}
      </p>

      <DialogContent
        showCloseButton={false}
        overlayClassName="backdrop-blur-none motion-reduce:animate-none"
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[38rem] flex-col gap-0 overflow-hidden rounded-lg border-fp-text-secondary/25 bg-fp-base shadow-none [color-scheme:dark] motion-reduce:animate-none sm:max-w-[38rem]"
      >
        <DialogHeader className="shrink-0 flex-row items-start justify-between gap-4 border-b border-fp-border px-4 py-4 sm:px-6">
          <div className="min-w-0 space-y-1">
            <DialogTitle className="text-xl leading-7 font-semibold tracking-tight">New invoice</DialogTitle>
            <DialogDescription className="text-sm leading-5 text-fp-text-secondary">
              The final number is assigned when you create the invoice.
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" className={SECONDARY_BUTTON} aria-label="Close">
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex min-h-0 flex-col">
          <div
            role="region"
            aria-label="Invoice details"
            tabIndex={0}
            className="fp-scroll min-h-0 space-y-4 overflow-y-auto px-4 py-4 [scrollbar-gutter:stable] focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-fp-accent sm:px-6"
          >
            <div>
              <label htmlFor="new-invoice-project" className={LABEL}>
                Project
              </label>
              <InvoiceSelect
                id="new-invoice-project"
                name={projectField.name}
                value={projectField.value}
                onBlur={projectField.onBlur}
                triggerRef={projectField.ref}
                onChange={(projectId) => {
                  projectField.onChange(projectId)
                  setValue('milestoneId', '')
                }}
                error={errors.projectId}
                placeholder="Select a project"
                options={projects.map((project) => ({ value: project.id, label: project.name }))}
              />
              <p role="status" className={estimatedNumber ? 'mt-2 text-xs text-fp-text-secondary' : 'sr-only'}>
                {estimatedNumber && (
                  <>Estimated number <span className="font-mono tabular-nums text-fp-text-primary">{estimatedNumber}</span></>
                )}
              </p>
              {errors.projectId && (
                <p id="new-invoice-project-error" className="mt-1 text-xs text-fp-warning">{errors.projectId.message}</p>
              )}
            </div>

            {milestones.length > 0 && (
              <div>
                <label htmlFor="new-invoice-milestone" className={LABEL}>
                  Milestone <span className="text-xs font-normal">(optional)</span>
                </label>
                <Controller
                  name="milestoneId"
                  control={control}
                  render={({ field }) => (
                    <InvoiceSelect
                      id="new-invoice-milestone"
                      name={field.name}
                      value={field.value || GENERAL_INVOICE}
                      onChange={(value) => field.onChange(value === GENERAL_INVOICE ? '' : value)}
                      onBlur={field.onBlur}
                      triggerRef={field.ref}
                      options={[
                        { value: GENERAL_INVOICE, label: 'General invoice' },
                        ...milestones.map((milestone) => ({ value: milestone.id, label: milestone.title })),
                      ]}
                    />
                  )}
                />
              </div>
            )}

            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_minmax(0,1fr)]">
              <div>
                <label htmlFor="new-invoice-amount" className={LABEL}>
                  Amount
                </label>
                <Input
                  id="new-invoice-amount"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  {...register('amount')}
                  aria-invalid={Boolean(errors.amount)}
                  aria-describedby={errors.amount ? 'new-invoice-amount-error' : undefined}
                  className={`${FIELD} fp-dark-popover font-mono tabular-nums shadow-none placeholder:text-fp-text-secondary dark:bg-fp-surface`}
                />
                {errors.amount && (
                  <p id="new-invoice-amount-error" className="mt-1 text-xs text-fp-warning">{errors.amount.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="new-invoice-currency" className={LABEL}>
                  Currency
                </label>
                <Controller
                  name="currency"
                  control={control}
                  render={({ field }) => (
                    <InvoiceSelect
                      id="new-invoice-currency"
                      name={field.name}
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      triggerRef={field.ref}
                      options={currencies.map((currency) => ({ value: currency, label: currency }))}
                    />
                  )}
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label id="new-invoice-due-date-label" htmlFor="new-invoice-due-date" className={LABEL}>
                  Due date <span className="text-xs font-normal">(optional)</span>
                </label>
                <Controller
                  name="dueDate"
                  control={control}
                  render={({ field }) => (
                    <InvoiceDueDatePicker
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      triggerRef={field.ref}
                    />
                  )}
                />
              </div>
            </div>

            {bankCurrency && selectedCurrency !== bankCurrency && (
              <p className="text-xs text-fp-text-secondary">
                The selected invoice bank account supports {bankCurrency}. Choose {bankCurrency} to offer bank transfer.
              </p>
            )}

            <div>
              <label htmlFor="new-invoice-note" className={LABEL}>
                Note <span className="text-xs font-normal">(optional)</span>
              </label>
              <Textarea
                id="new-invoice-note"
                rows={3}
                placeholder="What this invoice is for…"
                {...register('note')}
                className={`${CONTROL} fp-dark-popover fp-scroll block field-sizing-fixed min-h-0 resize-y shadow-none placeholder:text-fp-text-secondary dark:bg-fp-surface`}
              />
            </div>
          </div>

          <DialogFooter className="shrink-0 flex-col gap-2 border-t border-fp-border px-4 py-3 sm:flex-col sm:px-6">
            {serverError && <p role="alert" className="text-sm text-fp-warning">{serverError}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <DialogClose asChild>
                <Button type="button" variant="ghost" className={SECONDARY_BUTTON}>Cancel</Button>
              </DialogClose>
              <Button type="submit" disabled={isSubmitting} className={PRIMARY_BUTTON}>
                {isSubmitting && <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                {isSubmitting ? 'Creating…' : 'Create invoice'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
