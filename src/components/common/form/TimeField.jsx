import React from 'react';
import { TextField, InputAdornment } from '@mui/material';
import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';

/**
 * TimeField — Standardized time input with clock adornment and crisp outline styling.
 */
export default function TimeField({
  label,
  value,
  onChange,
  error,
  helperText,
  fullWidth = true,
  size = 'small',
  step = 300, // 5 min default step
  disabled = false,
  InputProps = {},
  inputProps = {},
  ...props
}) {
  return (
    <TextField
      fullWidth={fullWidth}
      size={size}
      label={label}
      type="time"
      value={value ?? ''}
      onChange={onChange}
      error={!!error}
      helperText={helperText}
      disabled={disabled}
      slotProps={{
        inputLabel: { shrink: true },
        htmlInput: {
          step,
          ...inputProps,
        },
      }}
      InputProps={{
        startAdornment: (
          <InputAdornment position="start" sx={{ color: '#64748B', ml: 0.5 }}>
            <AccessTimeOutlinedIcon sx={{ fontSize: '1.1rem' }} />
          </InputAdornment>
        ),
        ...InputProps,
      }}
      {...props}
    />
  );
}
