import React from 'react';
import { Box, Typography, FormHelperText } from '@mui/material';

/**
 * FormField — Reusable wrapper for form inputs providing consistent label positioning,
 * required asterisks, and error/helper text handling.
 */
export default function FormField({
  label,
  required = false,
  error = false,
  helperText = '',
  children,
  sx = {},
  ...props
}) {
  return (
    <Box sx={{ mb: 2, width: '100%', ...sx }} {...props}>
      {label && (
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 0.75 }}>
          <Typography
            component="label"
            variant="body2"
            sx={{
              fontWeight: 600,
              fontSize: '0.8125rem',
              color: error ? 'error.main' : '#334155',
              letterSpacing: '0.01em',
              display: 'inline-flex',
              alignItems: 'center',
            }}
          >
            {label}
            {required && (
              <Box component="span" sx={{ color: 'error.main', ml: 0.5, fontWeight: 700 }}>
                *
              </Box>
            )}
          </Typography>
        </Box>
      )}
      {children}
      {helperText && (
        <FormHelperText error={!!error} sx={{ mt: 0.5, ml: 0.5, fontSize: '0.75rem' }}>
          {helperText}
        </FormHelperText>
      )}
    </Box>
  );
}
