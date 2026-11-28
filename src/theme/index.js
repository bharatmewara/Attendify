import { createTheme } from '@mui/material/styles';

const theme = createTheme({
  palette: {
    primary: {
      main: '#6366F1', // Indigo-600
      light: '#818CF8',
      dark: '#4F46E5',
      contrastText: '#FFFFFF',
    },
    secondary: {
      main: '#0EA5E9', // Sky-500
      light: '#38BDF8',
      dark: '#0284C7',
      contrastText: '#FFFFFF',
    },
    success: {
      main: '#10B981', // Emerald-500
      light: '#34D399',
      dark: '#059669',
      contrastText: '#FFFFFF',
    },
    warning: {
      main: '#F59E0B', // Amber-500
      light: '#FBBF24',
      dark: '#D97706',
      contrastText: '#FFFFFF',
    },
    error: {
      main: '#EF4444', // Red-500
      light: '#F87171',
      dark: '#DC2626',
      contrastText: '#FFFFFF',
    },
    background: {
      default: '#F8FAFC', // Slate-50
      paper: '#FFFFFF',
    },
    text: {
      primary: '#0F172A', // Slate-900
      secondary: '#475569', // Slate-600 (higher contrast than 6B7280)
      disabled: '#94A3B8', // Slate-400
    },
    divider: '#E2E8F0', // Slate-200
    action: {
      hover: '#F1F5F9',
      selected: '#EEF2FF',
      disabled: '#94A3B8',
      disabledBackground: '#F8FAFC',
    },
  },
  typography: {
    fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    h4: { fontWeight: 700, letterSpacing: '-0.02em' },
    h5: { fontWeight: 700, letterSpacing: '-0.01em' },
    h6: { fontWeight: 600, letterSpacing: '-0.01em' },
    subtitle1: { fontWeight: 600 },
    subtitle2: { fontWeight: 600 },
    body1: { fontSize: '0.875rem', lineHeight: 1.5 },
    body2: { fontSize: '0.8125rem', lineHeight: 1.5 },
    button: { textTransform: 'none', fontWeight: 600, letterSpacing: '0.01em' },
  },
  shape: {
    borderRadius: 8, // Standard 8px across the application
  },
  components: {
    // Standard Form Control styling
    MuiFormControl: {
      defaultProps: {
        fullWidth: true,
        size: 'small',
      },
      styleOverrides: {
        root: {
          width: '100%',
        },
      },
    },

    // Crisp, readable Form Labels with white background to eliminate border strike-through
    MuiInputLabel: {
      defaultProps: {
        shrink: true,
      },
      styleOverrides: {
        root: {
          fontSize: '0.875rem',
          fontWeight: 600,
          color: '#475569',
          transformOrigin: 'top left',
          '&.Mui-focused': {
            color: '#4F46E5',
          },
          '&.Mui-error': {
            color: '#DC2626',
          },
          '&.Mui-disabled': {
            color: '#94A3B8',
          },
          '& .MuiInputLabel-asterisk': {
            color: '#EF4444',
            fontWeight: 700,
            marginLeft: '2px',
          },
        },
        shrink: {
          transform: 'translate(12px, -8px) scale(0.82) !important',
          backgroundColor: '#FFFFFF',
          padding: '0 6px',
          borderRadius: '4px',
          fontWeight: 600,
          zIndex: 2,
          maxWidth: 'calc(100% - 24px)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        },
        sizeSmall: {
          transform: 'translate(14px, 11px) scale(1)',
          '&.MuiInputLabel-shrink': {
            transform: 'translate(12px, -8px) scale(0.82) !important',
          },
        },
      },
    },

    // Standardized Outlined Inputs: 44-46px height, 1.5px border, subtle focus ring
    MuiOutlinedInput: {
      defaultProps: {
        size: 'small',
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
          backgroundColor: '#FFFFFF',
          minHeight: 44,
          fontSize: '0.875rem',
          color: '#0F172A',
          transition: 'border-color 0.15s ease-in-out, box-shadow 0.15s ease-in-out',
          '& .MuiOutlinedInput-notchedOutline': {
            borderColor: '#CBD5E1',
            borderWidth: '1.5px',
          },
          '&:hover .MuiOutlinedInput-notchedOutline': {
            borderColor: '#94A3B8',
            borderWidth: '1.5px',
          },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
            borderColor: '#6366F1',
            borderWidth: '2px',
          },
          '&.Mui-focused': {
            boxShadow: '0 0 0 3px rgba(99, 102, 241, 0.15)',
          },
          '&.Mui-error .MuiOutlinedInput-notchedOutline': {
            borderColor: '#EF4444',
            borderWidth: '1.5px',
          },
          '&.Mui-error.Mui-focused': {
            boxShadow: '0 0 0 3px rgba(239, 68, 68, 0.15)',
          },
          '&.Mui-disabled': {
            backgroundColor: '#F8FAFC',
            color: '#94A3B8',
            '& .MuiOutlinedInput-notchedOutline': {
              borderColor: '#E2E8F0',
            },
          },
        },
        input: {
          padding: '10.5px 14px',
          height: 'auto',
          boxSizing: 'border-box',
          fontSize: '0.875rem',
          '&::placeholder': {
            color: '#64748B',
            opacity: 1,
            fontWeight: 400,
          },
          '&:-webkit-autofill': {
            WebkitBoxShadow: '0 0 0 100px #FFFFFF inset !important',
            WebkitTextFillColor: '#0F172A !important',
          },
        },
        sizeSmall: {
          minHeight: 42,
          '& .MuiOutlinedInput-input': {
            padding: '9.5px 13px',
          },
        },
        multiline: {
          padding: 0,
          minHeight: 88,
          '& .MuiOutlinedInput-input': {
            padding: '12px 14px',
            lineHeight: 1.5,
          },
        },
      },
    },

    // Standard TextField configuration
    MuiTextField: {
      defaultProps: {
        variant: 'outlined',
        size: 'small',
        fullWidth: true,
      },
    },

    // Dropdown / Select Standardization
    MuiSelect: {
      defaultProps: {
        displayEmpty: true,
        size: 'small',
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
          width: '100%',
        },
        select: {
          display: 'flex',
          alignItems: 'center',
          padding: '9.5px 14px !important',
          minHeight: '22px',
          boxSizing: 'border-box',
          fontSize: '0.875rem',
          color: '#0F172A',
          '&:focus': {
            backgroundColor: 'transparent',
          },
        },
        icon: {
          color: '#64748B',
          right: 10,
          top: 'calc(50% - 12px)',
          fontSize: '1.25rem',
        },
      },
    },

    // Menu and Dropdown List Polish
    MuiMenu: {
      styleOverrides: {
        paper: {
          borderRadius: 10,
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.05)',
          border: '1px solid #E2E8F0',
          padding: '4px 0',
          marginTop: 4,
          maxHeight: 320,
        },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          fontSize: '0.875rem',
          minHeight: 38,
          paddingTop: 8,
          paddingBottom: 8,
          paddingLeft: 14,
          paddingRight: 14,
          borderRadius: 6,
          margin: '2px 6px',
          color: '#1E293B',
          fontWeight: 500,
          '&.Mui-selected': {
            backgroundColor: '#EEF2FF',
            color: '#4F46E5',
            fontWeight: 600,
            '&:hover': {
              backgroundColor: '#E0E7FF',
            },
          },
          '&:hover': {
            backgroundColor: '#F8FAFC',
          },
        },
      },
    },

    // Helper Text
    MuiFormHelperText: {
      styleOverrides: {
        root: {
          fontSize: '0.785rem',
          marginTop: '4px',
          marginLeft: '2px',
          color: '#64748B',
          '&.Mui-error': {
            color: '#DC2626',
            fontWeight: 500,
          },
        },
      },
    },

    // Autocomplete
    MuiAutocomplete: {
      styleOverrides: {
        root: {
          '& .MuiOutlinedInput-root': {
            padding: '4px 8px !important',
          },
        },
        paper: {
          borderRadius: 10,
          boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1)',
          border: '1px solid #E2E8F0',
        },
      },
    },

    // Switches
    MuiSwitch: {
      styleOverrides: {
        root: {
          width: 44,
          height: 24,
          padding: 0,
        },
        switchBase: {
          padding: 2,
          '&.Mui-checked': {
            transform: 'translateX(20px)',
            color: '#FFFFFF',
            '& + .MuiSwitch-track': {
              backgroundColor: '#6366F1',
              opacity: 1,
              border: 0,
            },
          },
        },
        thumb: {
          width: 20,
          height: 20,
          boxShadow: '0 2px 4px 0 rgba(0,0,0,0.2)',
        },
        track: {
          borderRadius: 12,
          backgroundColor: '#CBD5E1',
          opacity: 1,
        },
      },
    },

    // Checkbox and Radio
    MuiCheckbox: {
      styleOverrides: {
        root: {
          color: '#94A3B8',
          padding: 6,
          '&.Mui-checked': {
            color: '#6366F1',
          },
        },
      },
    },
    MuiRadio: {
      styleOverrides: {
        root: {
          color: '#94A3B8',
          padding: 6,
          '&.Mui-checked': {
            color: '#6366F1',
          },
        },
      },
    },

    // Buttons
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          boxShadow: 'none',
          '&:hover': {
            boxShadow: 'none',
          },
        },
        contained: {
          boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
          '&:hover': {
            boxShadow: '0 4px 6px -1px rgba(99, 102, 241, 0.2), 0 2px 4px -2px rgba(99, 102, 241, 0.2)',
          },
        },
        sizeSmall: {
          height: 36,
          fontSize: '0.8125rem',
          padding: '6px 12px',
        },
        sizeMedium: {
          height: 42,
          fontSize: '0.875rem',
          padding: '8px 16px',
        },
        sizeLarge: {
          height: 48,
          fontSize: '1rem',
          padding: '10px 20px',
        },
      },
    },

    // Dialogs & Modals
    MuiDialog: {
      styleOverrides: {
        paper: {
          borderRadius: 14,
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
          border: '1px solid #E2E8F0',
        },
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          fontSize: '1.125rem',
          fontWeight: 700,
          color: '#0F172A',
          padding: '20px 24px 12px',
        },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: {
          padding: '16px 24px',
        },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: {
          padding: '14px 24px 20px',
          borderTop: '1px solid #F1F5F9',
        },
      },
    },

    // Card and Paper
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: 'none',
          boxShadow: '0px 1px 3px rgba(0,0,0,0.06), 0px 1px 2px rgba(0,0,0,0.04)',
        },
        outlined: {
          borderColor: '#E2E8F0',
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          borderRadius: 12,
          border: '1px solid #E2E8F0',
          boxShadow: '0px 1px 3px rgba(0,0,0,0.05)',
        },
      },
    },
  },
});

export default theme;
