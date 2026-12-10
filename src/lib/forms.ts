import { z } from 'zod';

/** A field on a public form, as stored in FormDefinition.fields and edited in the form builder. */
export type FormField = {
  name: string;
  label: string;
  type: 'text' | 'email' | 'tel' | 'date' | 'number' | 'select' | 'textarea' | 'checkbox';
  required?: boolean;
  half?: boolean;
  placeholder?: string;
  hint?: string;
  options?: string[];
  rows?: number;
};

export type PublicFormDefinition = {
  key: string;
  submitLabel: string;
  successTitle: string;
  successBody: string;
  note: string | null;
  errorMessage: string;
  fields: FormField[];
};

export const formFieldSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/, 'Use lowercase letters, numbers and underscores'),
  label: z.string().min(1),
  type: z.enum(['text', 'email', 'tel', 'date', 'number', 'select', 'textarea', 'checkbox']),
  required: z.boolean().optional(),
  half: z.boolean().optional(),
  placeholder: z.string().optional(),
  hint: z.string().optional(),
  options: z.array(z.string()).optional(),
  rows: z.number().int().min(1).max(20).optional(),
});

/** One plain address. Commas, brackets and quotes are refused so it can never be read as a list of recipients. */
export const EMAIL_RE = /^[^\s@,;:<>()[\]"\\]{1,64}@[^\s@,;:<>()[\]"\\]{1,185}\.[^\s@,;:<>()[\]"\\]{2,}$/;

const maxLength = (field: FormField) => (field.type === 'textarea' ? 5000 : 500);

export const messages = {
  required: 'This field is required.',
  confirm: 'Please confirm to continue.',
  email: 'Please enter a valid email address.',
  long: 'This is too long. Please shorten it.',
};

const checked = (v: unknown) => v === true || v === 'true' || v === 'on';

/** Same rules on the client and the server. */
export function validateSubmission(fields: FormField[], values: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const v = values[field.name];
    const empty = field.type === 'checkbox' ? !checked(v) : typeof v !== 'string' || !v.trim();
    if (field.required && empty) errors[field.name] = field.type === 'checkbox' ? messages.confirm : messages.required;
    else if (field.type === 'email' && typeof v === 'string' && v && !EMAIL_RE.test(v.trim())) errors[field.name] = messages.email;
    else if (field.type === 'select' && typeof v === 'string' && v && field.options && !field.options.includes(v))
      errors[field.name] = messages.required;
    else if (typeof v === 'string' && v.length > maxLength(field)) errors[field.name] = messages.long;
  }
  return errors;
}

/** Keeps only declared fields, coerced to strings/booleans and length-limited. */
export function cleanSubmission(fields: FormField[], values: Record<string, unknown>) {
  const out: Record<string, string | boolean> = {};
  for (const field of fields) {
    const v = values[field.name];
    if (field.type === 'checkbox') out[field.name] = checked(v);
    else out[field.name] = typeof v === 'string' ? v.trim().slice(0, maxLength(field)) : '';
  }
  return out;
}
