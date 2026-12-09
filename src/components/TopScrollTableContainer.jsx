import { useEffect, useRef, useState } from 'react';
import { Box, Paper, TableContainer } from '@mui/material';

/**
 * Dual-scrollbar TableContainer with frame-locked scroll synchronization
 * and deduplicated ResizeObserver updates to avoid horizontal scrollbar jitter.
 */
export default function TopScrollTableContainer({ children, sx = {}, containerSx = {} }) {
  const topRef = useRef(null);
  const bodyRef = useRef(null);
  const topSpacerRef = useRef(null);
  const activeSyncRef = useRef(null);
  const rafSyncRef = useRef(0);
  const lastScrollWidthRef = useRef(0);
  const [hasOverflow, setHasOverflow] = useState(false);

  const syncFromTop = () => {
    const topEl = topRef.current;
    const bodyEl = bodyRef.current;
    if (!topEl || !bodyEl) return;
    if (activeSyncRef.current === 'body') return;
    const nextLeft = Math.round(topEl.scrollLeft);
    if (Math.round(bodyEl.scrollLeft) === nextLeft) return;

    activeSyncRef.current = 'top';
    bodyEl.scrollLeft = nextLeft;
    if (rafSyncRef.current) cancelAnimationFrame(rafSyncRef.current);
    rafSyncRef.current = requestAnimationFrame(() => {
      activeSyncRef.current = null;
    });
  };

  const syncFromBody = () => {
    const topEl = topRef.current;
    const bodyEl = bodyRef.current;
    if (!topEl || !bodyEl) return;
    if (activeSyncRef.current === 'top') return;
    const nextLeft = Math.round(bodyEl.scrollLeft);
    if (Math.round(topEl.scrollLeft) === nextLeft) return;

    activeSyncRef.current = 'body';
    topEl.scrollLeft = nextLeft;
    if (rafSyncRef.current) cancelAnimationFrame(rafSyncRef.current);
    rafSyncRef.current = requestAnimationFrame(() => {
      activeSyncRef.current = null;
    });
  };

  useEffect(() => {
    let measureRaf = 0;
    const updateWidth = () => {
      if (measureRaf) cancelAnimationFrame(measureRaf);
      measureRaf = requestAnimationFrame(() => {
        const bodyEl = bodyRef.current;
        const spacerEl = topSpacerRef.current;
        if (!bodyEl || !spacerEl) return;
        const scrollW = bodyEl.scrollWidth;
        const clientW = bodyEl.clientWidth;
        const nextOverflow = scrollW > clientW + 1;
        setHasOverflow((prev) => (prev === nextOverflow ? prev : nextOverflow));
        if (scrollW !== lastScrollWidthRef.current) {
          lastScrollWidthRef.current = scrollW;
          spacerEl.style.width = `${scrollW}px`;
        }
      });
    };

    updateWidth();
    const timer = setTimeout(updateWidth, 120);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateWidth) : null;
    if (ro && bodyRef.current) {
      ro.observe(bodyRef.current);
      if (bodyRef.current.firstElementChild) {
        ro.observe(bodyRef.current.firstElementChild);
      }
    }
    window.addEventListener('resize', updateWidth);
    return () => {
      if (measureRaf) cancelAnimationFrame(measureRaf);
      if (rafSyncRef.current) cancelAnimationFrame(rafSyncRef.current);
      clearTimeout(timer);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, []);

  return (
    <Box sx={{ position: 'relative', width: '100%', minWidth: 0, ...containerSx }}>
      <Box
        ref={topRef}
        onScroll={syncFromTop}
        sx={{
          overflowX: hasOverflow ? 'auto' : 'hidden',
          overflowY: 'hidden',
          height: hasOverflow ? 12 : 0,
          mb: hasOverflow ? '-1px' : 0,
          scrollBehavior: 'auto',
          overscrollBehaviorX: 'contain',
          scrollbarWidth: 'thin',
          scrollbarColor: '#94A3B8 #F1F5F9',
          '&::-webkit-scrollbar': { height: 8 },
          '&::-webkit-scrollbar-track': { bgcolor: '#F1F5F9', borderRadius: 4 },
          '&::-webkit-scrollbar-thumb': { bgcolor: '#94A3B8', borderRadius: 4, '&:hover': { bgcolor: '#64748B' } },
        }}
      >
        <Box ref={topSpacerRef} sx={{ height: 1, minWidth: '100%' }} />
      </Box>

      <TableContainer
        component={Paper}
        variant="outlined"
        ref={bodyRef}
        onScroll={syncFromBody}
        sx={{
          borderRadius: 2,
          overflowX: 'auto',
          width: '100%',
          maxWidth: '100%',
          scrollBehavior: 'auto',
          overscrollBehaviorX: 'contain',
          scrollbarWidth: 'thin',
          scrollbarColor: '#94A3B8 #F1F5F9',
          '& .MuiTableHead-root .MuiTableRow-root': { position: 'sticky', top: 0, zIndex: 4 },
          '& .MuiTableHead-root .MuiTableCell-root': {
            position: 'sticky',
            top: 0,
            bgcolor: '#F8FAFC',
            zIndex: 4,
            boxShadow: 'inset 0 -2px 0 #E2E8F0',
          },
          '&::-webkit-scrollbar': { height: 8 },
          '&::-webkit-scrollbar-track': { bgcolor: '#F1F5F9' },
          '&::-webkit-scrollbar-thumb': { bgcolor: '#94A3B8', borderRadius: 4, '&:hover': { bgcolor: '#64748B' } },
          ...sx,
        }}
      >
        {children}
      </TableContainer>
    </Box>
  );
}
