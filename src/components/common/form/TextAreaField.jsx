import React from 'react';
import { TextField } from '@mui/material';

/**
 * TextAreaField — Standardized multi-line text input with proper spacing,
 * label placement, and min-height.
 */
export default function TextAreaField({
  label,
  value,
  onChange,
  rows = 3,
  minRows = 3,
  maxRows = 6,
  placeholder,
  error,
  helperText,
  fullWidth = true,
  disabled = false,
  ...props
}) {
  return (
    <TextField
      multiline
      fullWidth={fullWidth}
      label={label}
      value={value ?? ''}
      onChange={onChange}
      minRows={minRows}
      maxRows={maxRows}
      placeholder={placeholder}
      error={!!error}
      helperText={helperText}
      disabled={disabled}
      slotProps={{
        inputLabel: { shrink: true },
      }}
      {...props}
    />
  );
}
