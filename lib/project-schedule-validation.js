import { z } from 'zod'
import { ValidationError } from './errors.js'

export const projectDateInput = z.iso.date({ error: 'Enter a valid calendar date.' })
  .refine((value) => !value.startsWith('0000'), 'Enter a valid calendar date.')

export const optionalProjectDate = projectDateInput.transform((value) => new Date(value)).nullish()

export function assertProjectDateOrder(startDate, targetDeliveryDate) {
  if (startDate && targetDeliveryDate && targetDeliveryDate < startDate) {
    throw new ValidationError('Target delivery date must be on or after the start date.')
  }
}
