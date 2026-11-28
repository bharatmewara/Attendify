import React from 'react';
import { TextField, InputAdornment } from '@mui/material';
import CalendarTodayOutlinedIcon from '@mui/icons-material/CalendarTodayOutlined';

/**
 * DateField — Standardized date input with calendar adornment and crisp outline styling.
 */
export default function DateField({
  label,
  value,
  onChange,
  error,
  helperText,
  fullWidth = true,
  size = 'small',
  min,
  max,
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
      type="date"
      value={value ?? ''}
      onChange={onChange}
      error={!!error}
      helperText={helperText}
      disabled={disabled}
      slotProps={{
        inputLabel: { shrink: true },
        htmlInput: {
          min,
          max,
          ...inputProps,
        },
      }}
      InputProps={{
        startAdornment: (
          <InputAdornment position="start" sx={{ color: '#64748B', ml: 0.5 }}>
            <CalendarTodayOutlinedIcon sx={{ fontSize: '1.1rem' }} />
          </InputAdornment>
        ),
        ...InputProps,
      }}
      {...props}
    />
  );
}
