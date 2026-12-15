import * as React from 'react';
import { cn } from '../../lib/utils';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type, ...props }, ref) => (
  <input
    type={type}
    className={cn(
      'flex h-10 w-full rounded-xl border border-line bg-panel px-3.5 py-2 text-sm text-text shadow-sm outline-none transition placeholder:text-mute/80 hover:border-ink/20 focus:border-signal focus:ring-2 focus:ring-signal/20 disabled:opacity-60',
      className
    )}
    ref={ref}
    {...props}
  />
));
Input.displayName = 'Input';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <select
    className={cn(
      'h-10 rounded-xl border border-line bg-panel px-3 text-sm text-text shadow-sm outline-none transition hover:border-ink/20 focus:border-signal focus:ring-2 focus:ring-signal/20',
      className
    )}
    ref={ref}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = 'Select';
