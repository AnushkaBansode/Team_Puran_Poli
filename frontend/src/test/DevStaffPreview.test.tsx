import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { isDevStaffPreviewActive, setDevStaffPreviewActive } from '../services/apiClient';

const originalFetch = globalThis.fetch;

function renderAt(initialRoute: string) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <AppRoutes />
    </MemoryRouter>
  );
}

describe('Development-Only Staff Dashboard Visual Preview', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    setDevStaffPreviewActive(false);
    globalThis.fetch = vi.fn(async () => {
      throw new Error('Network unavailable during offline visual preview');
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    setDevStaffPreviewActive(false);
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('renders all four existing staff dashboards on /dev-preview/* without credentials', async () => {
    const routes: Array<{ path: string; expectedText: RegExp; expectedLink: string }> = [
      {
        path: '/dev-preview/officer/dashboard',
        expectedText: /Officer Portal/i,
        expectedLink: '/dev-preview/officer/assigned-grievances',
      },
      {
        path: '/dev-preview/department/dashboard',
        expectedText: /Department Portal/i,
        expectedLink: '/dev-preview/department/department-analytics',
      },
      {
        path: '/dev-preview/human-review/dashboard',
        expectedText: /Human Review Portal/i,
        expectedLink: '/dev-preview/human-review/sensitive-cases',
      },
      {
        path: '/dev-preview/admin/dashboard',
        expectedText: /Administrator \/ Collector Portal/i,
        expectedLink: '/dev-preview/admin/audit-logs',
      },
    ];

    for (const item of routes) {
      const view = renderAt(item.path);
      await waitFor(() => {
        expect(screen.getByText('DEV VISUAL PREVIEW')).toBeInTheDocument();
        expect(screen.getAllByText(item.expectedText).length).toBeGreaterThan(0);
      });
      const navLinks = screen.getAllByRole('link').map((el) => el.getAttribute('href'));
      expect(navLinks).toContain(item.expectedLink);
      expect(isDevStaffPreviewActive()).toBe(true);
      view.unmount();
      expect(isDevStaffPreviewActive()).toBe(false);
    }
  });

  it('keeps production protected staff routes blocked for unauthenticated users', async () => {
    for (const protectedPath of [
      '/officer/dashboard',
      '/department/dashboard',
      '/human-review/dashboard',
      '/admin/dashboard',
    ]) {
      const view = renderAt(protectedPath);
      await waitFor(() => {
        expect(screen.queryByText('DEV VISUAL PREVIEW')).not.toBeInTheDocument();
        expect(screen.getByText(/Sign In to Portal/i)).toBeInTheDocument();
      });
      expect(isDevStaffPreviewActive()).toBe(false);
      view.unmount();
    }
  });
});
