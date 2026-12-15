import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]',
  {
    variants: {
      variant: {
        default:
          'bg-signal text-white shadow-sm shadow-signal/25 hover:bg-signal-ink hover:shadow-md hover:shadow-signal/20',
        dark: 'bg-ink text-white shadow-sm hover:bg-ink-2',
        secondary: 'bg-grey-soft text-text hover:bg-line-soft',
        outline:
          'border border-line bg-panel/90 text-text shadow-sm hover:border-ink/20 hover:bg-grey-soft',
        ghost: 'text-text hover:bg-grey-soft',
        danger: 'bg-bad text-white shadow-sm hover:bg-[#991b1b]',
        inverse:
          'border border-white/15 bg-white/8 text-white backdrop-blur-sm hover:bg-white/14',
      },
      size: {
        default: 'h-10 px-4',
        sm: 'h-8 rounded-lg px-3 text-xs',
        lg: 'h-11 px-6 text-[15px]',
        icon: 'h-10 w-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';
