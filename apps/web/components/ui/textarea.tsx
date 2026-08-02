import * as React from "react";
import { cn } from "../../lib/utils";
export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("field-input min-h-28 resize-y py-3", className)} {...props} />;
}

