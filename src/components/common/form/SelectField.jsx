import React from 'react';
import { TextField, MenuItem } from '@mui/material';

/**
 * SelectField — Standardized dropdown select component.
 * Supports options as [{ value, label }] or simple strings, with clean placeholder support.
 */
export default function SelectField({
  label,
  value,
  onChange,
  options = [],
  placeholder = 'Select an option',
  error,
  helperText,
  fullWidth = true,
  size = 'small',
  disabled = false,
  ...props
}) {
  return (
    <TextField
      select
      fullWidth={fullWidth}
      size={size}
      label={label}
      value={value ?? ''}
      onChange={onChange}
      error={!!error}
      helperText={helperText}
      disabled={disabled}
      slotProps={{
        inputLabel: { shrink: true },
        select: {
          displayEmpty: !!placeholder,
        },
      }}
      {...props}
    >
      {placeholder && (
        <MenuItem value="" disabled sx={{ color: '#94A3B8', fontStyle: 'italic' }}>
          {placeholder}
        </MenuItem>
      )}
      {options.map((opt) => {
        const optValue = typeof opt === 'object' && opt !== null ? opt.value : opt;
        const optLabel = typeof opt === 'object' && opt !== null ? opt.label : opt;
        return (
          <MenuItem key={String(optValue)} value={optValue}>
            {optLabel}
          </MenuItem>
        );
      })}
    </TextField>
  );
}
