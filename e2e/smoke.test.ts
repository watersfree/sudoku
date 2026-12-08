import { test, expect } from '@playwright/test';

test.describe('Sudoku Web App Smoke Test', () => {
  let pageErrors: string[] = [];
  let consoleErrors: string[] = [];

  test.beforeEach(async ({ page }) => {
    pageErrors = [];
    consoleErrors = [];
    page.on('pageerror', err => {
      pageErrors.push(err.message);
    });
    page.on('console', msg => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
  });

  test.afterEach(async () => {
    const severeConsoleErrors = consoleErrors.filter(
      err =>
        !/AudioContext was not allowed to start/i.test(err) &&
        !/play\(\) failed because the user didn't interact/i.test(err),
    );
    expect(pageErrors).toEqual([]);
    expect(severeConsoleErrors).toEqual([]);
  });

  test('loads game board, interacts with cells, verifies BGM themes and timer reset', async ({ page }) => {
    // Mark onboarding completed before load
    await page.addInitScript(() => {
      localStorage.setItem('sudoku_onboarding_v1', JSON.stringify({
        completed: true,
        step: 'idle',
        practiceFinished: true,
        tipsShown: {
          pencilMode: true,
          checkpointIntro: true,
          conflictWarning: true,
          victoryReplay: true,
        },
      }));
    });

    await page.goto('/');

    // 1. Check title and PWA manifest link
    await expect(page).toHaveTitle(/数独|Sudoku/i);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');

    // If onboarding modal is somehow shown, dismiss it
    const skipBtn = page.getByRole('button', { name: '暂时跳过' });
    if (await skipBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await skipBtn.click();
    }

    // 2. Open sound settings modal from header
    const audioBtn = page.getByRole('button', { name: /音效/i }).first();
    await expect(audioBtn).toBeVisible({ timeout: 5000 });
    await audioBtn.click();

    // Verify independent volume slider exists
    const masterSlider = page.getByRole('slider', { name: /主音量/i });
    await expect(masterSlider).toBeVisible();

    // 3. Verify BGM themes (bowls, piano, rain) exist in the modal
    const bowlsBtn = page.getByRole('button', { name: /空灵颂钵/i });
    const pianoBtn = page.getByRole('button', { name: /钢琴 Lo-fi/i });
    const rainBtn = page.getByRole('button', { name: /静谧细[语雨]/i });

    await expect(bowlsBtn).toBeVisible();
    await expect(pianoBtn).toBeVisible();
    await expect(rainBtn).toBeVisible();

    // Switch theme to piano
    await pianoBtn.click();
    await expect(pianoBtn).toHaveClass(/border-emerald/);

    // Switch theme to rain
    await rainBtn.click();
    await expect(rainBtn).toHaveClass(/border-emerald/);

    // Close modal by clicking backdrop
    const modalBackdrop = page.locator('[data-modal="true"]').first();
    await modalBackdrop.click({ position: { x: 5, y: 5 } });
    await expect(modalBackdrop).not.toBeVisible();

    // 4. Start a game challenge
    const startBtn = page.getByRole('button', { name: /开启.*挑战/i });
    await expect(startBtn).toBeVisible();
    await startBtn.click();

    // 5. Game board is rendered with cells
    const cell0 = page.locator('[data-cell-index="0"]');
    await expect(cell0).toBeVisible({ timeout: 5000 });
    await cell0.click();

    // 6. Test Pencil mode toggle & Hint button (5-col toolbar)
    const pencilBtn = page.locator('#ctrl-pencil');
    await expect(pencilBtn).toBeVisible();
    await pencilBtn.click();
    await expect(pencilBtn).toContainText('笔记');

    const hintBtn = page.locator('#ctrl-hint');
    await expect(hintBtn).toBeVisible();

    // 7. Verify timer actually advances before pausing & resetting (prevents frozen-timer false positives)
    const timer = page.getByTestId('game-timer');
    await expect(timer).not.toHaveText(/00:0[01]/, { timeout: 5000 });

    // 8. Test Pause, verify rules in pause overlay, and Reset Board -> Timer should reset to 00:00
    const pauseBtn = page.getByRole('button', { name: '暂停游戏' });
    await pauseBtn.click();

    const rulesInPause = page.getByText(/数独标准规则/i);
    await expect(rulesInPause).toBeVisible();

    const resetBtn = page.getByRole('button', { name: /全新开始/i });
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();

    const confirmBtn = page.getByRole('button', { name: '确定' });
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();

    // Verify targeted timer element resets to 00:00 (or 00:01 if immediate tick)
    await expect(timer).toHaveText(/00:0[01]/, { timeout: 3000 });
  });

  test('verifies onboarding restart in About modal and long-press 3s easter egg', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('sudoku_onboarding_v1', JSON.stringify({
        completed: true,
        step: 'idle',
        practiceFinished: true,
        tipsShown: {},
      }));
    });

    await page.goto('/');

    // 1. Open About modal from header
    const aboutBtn = page.getByRole('button', { name: /关于/i }).first();
    await expect(aboutBtn).toBeVisible({ timeout: 5000 });
    await aboutBtn.click();

    // 2. Verify Onboarding section, accessible tabs, and switches exist inside About modal
    await expect(page.getByRole('tablist', { name: /关于与导入导出/ })).toBeVisible();
    await expect(page.getByRole('switch', { name: /切换智能逻辑提示界面/ })).toHaveAttribute('aria-checked', 'true');
    const restartOnboardingBtn = page.locator('#btn-restart-onboarding');
    await expect(restartOnboardingBtn).toBeVisible();
    await expect(restartOnboardingBtn).toContainText('重新开始新手引导');
    await expect(page.getByText('PWA 离线应用')).toBeVisible();

    // Close about modal
    const closeBtn = page.getByRole('button', { name: '关闭' });
    await closeBtn.click();
    await expect(restartOnboardingBtn).not.toBeVisible();

    // 3. Switch to 3-Star (Hard) difficulty and start game
    const hardRadio = page.getByRole('radio', { name: /3 星/i });
    await hardRadio.click();

    const startBtn = page.getByRole('button', { name: /开启.*挑战/i });
    await startBtn.click();

    // 4. Test Hint long-press 3 seconds for Auto-Notes easter egg
    const hintBtn = page.locator('#ctrl-hint');
    await expect(hintBtn).toBeVisible({ timeout: 5000 });

    // Pointer down to initiate 3s charge and wait for toast directly without fragile fixed sleep
    await hintBtn.dispatchEvent('pointerdown', { button: 0 });
    await expect(hintBtn).toContainText('蓄力中');

    const toast = page.getByText(/触发隐藏彩蛋/i);
    await expect(toast).toBeVisible({ timeout: 6000 });
    await hintBtn.dispatchEvent('pointerup', { button: 0 });
  });

  test('verifies erase lock mode on double click, continuous erase, single click unlock, and cell double-click remove', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('sudoku_onboarding_v1', JSON.stringify({
        completed: true,
        step: 'idle',
        practiceFinished: true,
        tipsShown: {},
      }));
    });

    await page.goto('/');

    // Start game
    const startBtn = page.getByRole('button', { name: /开启.*挑战/i });
    await startBtn.click();

    const eraseBtn = page.locator('#ctrl-erase');
    await expect(eraseBtn).toBeVisible({ timeout: 5000 });
    await expect(eraseBtn).toContainText('擦除');

    // Find an empty editable cell by its stable ID
    const firstEmptyCell = page.locator('[role="gridcell"][aria-label*="空格"]').first();
    await expect(firstEmptyCell).toBeVisible({ timeout: 5000 });
    const cellId = await firstEmptyCell.getAttribute('id');
    const targetCell = page.locator(`#${cellId}`);
    await targetCell.click();

    // Fill a number with keyboard
    await page.keyboard.press('1');
    await expect(targetCell).toContainText('1');

    // 1. Double-click the cell to remove the number
    await targetCell.dblclick();
    await expect(targetCell).not.toContainText('1');

    // Fill another number (select number 1 from bottom keypad, then tap cell)
    const kbd1 = page.locator('#kbd-col-1');
    await kbd1.click();
    await targetCell.click();
    await expect(targetCell).toContainText('1');

    // 2. Double-click Erase button to enter lock mode
    await eraseBtn.dblclick();
    await expect(eraseBtn).toContainText('已锁定');

    // Click the cell to erase it in lock mode
    await targetCell.click();
    await expect(targetCell).not.toContainText('1');
    // Verify it remains locked (continuous erase)
    await expect(eraseBtn).toContainText('已锁定');

    // 3. Single click Erase button to unlock
    await eraseBtn.click();
    await expect(eraseBtn).toContainText('擦除');
  });

  test('verifies P0 fixes: dark class sync, hint auto-fill, onboarding reload recovery, and save-conflict return escape', async ({ page }) => {
    // 1. Seed a stale persisted practice state to verify reload recovery (P0-3)
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('p0_test_seeded')) {
        localStorage.setItem('sudoku_onboarding_v1', JSON.stringify({
          completed: true,
          step: 'pro_practice',
          practiceFinished: false,
          tipsShown: {
            pencilMode: true,
            checkpointIntro: true,
            conflictWarning: true,
            victoryReplay: true,
          },
        }));
        sessionStorage.setItem('p0_test_seeded', '1');
      }
    });

    await page.goto('/');

    // 2. Verify Tailwind v4 .dark class toggles in sync with manual theme button (P0-5)
    const themeBtn = page.getByRole('button', { name: /切换.*主题/ });
    await expect(themeBtn).toBeVisible({ timeout: 5000 });
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await themeBtn.click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await themeBtn.click();
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

    // 3. Start a gentle game and confirm digit 5 is selectable (not trapped in practice lock)
    await page.getByRole('button', { name: /开启.*挑战/i }).click();
    await expect(page.locator('[data-cell-index="0"]')).toBeVisible({ timeout: 5000 });
    const kbd5 = page.locator('#kbd-col-5');
    await kbd5.click();
    await expect(kbd5).toHaveAttribute('aria-pressed', 'true');

    // 4. Verify Hint card shows by default and fills a cell on Naked/Hidden Single (P0-1, P0-2)
    const emptyCells = page.locator('[role="gridcell"][aria-label*="空格"]');
    const beforeEmptyCount = await emptyCells.count();
    await page.locator('#ctrl-hint').click();
    const fillBtn = page.getByRole('button', { name: /自动填入推荐值/ });
    await expect(fillBtn).toBeVisible({ timeout: 3000 });
    await fillBtn.click();
    await expect(emptyCells).toHaveCount(beforeEmptyCount - 1, { timeout: 3000 });

    // 5. Simulate multi-tab ownership conflict and verify returnToHome escape dialog (P0-4)
    await page.evaluate(() => {
      localStorage.setItem('sudoku_save_owner_v1', JSON.stringify({
        writerId: 'tab:other-tab',
        sessionId: 'game:other-session',
      }));
    });
    await page.locator('button[title="返回主页 (自动保存)"]').click();
    const discardBtn = page.getByRole('button', { name: '放弃未保存进度并返回主页' });
    await expect(discardBtn).toBeVisible({ timeout: 3000 });
    await discardBtn.click();
    await expect(page.locator('[data-layout="home-screen"]')).toBeVisible({ timeout: 5000 });
  });

  test('verifies Batch 3 fixes: PWA shortcut launch, modal keyboard isolation, pause inert board, and completed import rejection', async ({ page }) => {
    // 1. Launching via PWA shortcut /?action=new enters game directly and clears query string
    await page.goto('/?action=new');
    await expect(page.locator('[data-cell-index="0"]')).toBeVisible({ timeout: 5000 });
    expect(new URL(page.url()).search).toBe('');

    // 2. Opening Audio Settings modal blocks global keyboard shortcuts (1-9, P) from mutating the game behind it
    const pencilBtn = page.locator('#ctrl-pencil');
    await expect(pencilBtn).toContainText('大字');
    const firstEmptyCell = page.locator('[role="gridcell"][aria-label*="空格"]').first();
    const cellId = await firstEmptyCell.getAttribute('id');
    const targetCell = page.locator(`#${cellId}`);
    await targetCell.click();

    await page.getByRole('button', { name: '音效与音量设置' }).click();
    await expect(page.getByRole('dialog', { name: '音效与音量设置' })).toBeVisible();
    await page.keyboard.press('p');
    await page.keyboard.press('1');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '音效与音量设置' })).not.toBeVisible();
    await expect(pencilBtn).toContainText('大字');
    await expect(targetCell).not.toContainText('1');

    // 3. Pausing marks the board container inert to block keyboard/screen-reader leaking
    await page.getByRole('button', { name: '暂停游戏' }).click();
    await expect(page.locator('#sudoku-board-card')).toHaveAttribute('inert', '');
    await page.getByRole('button', { name: '继续解答' }).click();
    await expect(page.locator('#sudoku-board-card')).not.toHaveAttribute('inert', '');

    // 4. Reject importing a completed 0-empty-cell 81-char board
    await page.getByRole('button', { name: '返回主页（自动保存）' }).click();
    await expect(page.locator('[data-layout="home-screen"]')).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: '关于与导入导出' }).click();
    await page.getByRole('tab', { name: /代码与双向导入/ }).click();
    const importBox = page.getByRole('textbox', { name: /导入数独代码/ });
    await importBox.fill('534678912672195348198342567859761423426853791713924856961537284287419635345286179');
    await page.getByRole('button', { name: /一键解析并导入/ }).click();
    await expect(page.getByText(/不支持导入已全部填满的完结棋盘/)).toBeVisible();
  });

  test('verifies desktop 3-column zero-scroll adaptive layout and removal of header install button', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.addInitScript(() => {
      localStorage.setItem('sudoku_onboarding_v1', JSON.stringify({
        completed: true,
        step: 'idle',
        practiceFinished: true,
        tipsShown: {
          pencilMode: true,
          checkpointIntro: true,
          conflictWarning: true,
          victoryReplay: true,
        },
      }));
    });

    await page.goto('/');

    // 1. Even if beforeinstallprompt fires, Home header has no install button (kept inside About modal only)
    await page.evaluate(() => {
      const evt = new Event('beforeinstallprompt') as Event & {
        prompt?: () => Promise<void>;
        userChoice?: Promise<{ outcome: 'dismissed' }>;
      };
      evt.prompt = async () => {};
      evt.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(evt);
    });
    await expect(page.locator('#btn-header-install-pwa')).toHaveCount(0);

    // About modal still keeps the PWA install button
    await page.getByRole('button', { name: '关于与导入导出' }).click();
    await expect(page.locator('#btn-install-pwa')).toBeVisible();
    await page.keyboard.press('Escape');

    // 2. Start a game and assert exact board-height aligned rails (Left Nav | Center Board | Action Strip | 1-9 Stack) with zero scroll
    await page.getByRole('button', { name: /开启.*挑战/i }).click();
    const navRail = page.locator('[data-layout="game-nav-rail"]');
    const boardFrame = page.locator('#sudoku-board-card-wrapper');
    const controlPanel = page.locator('[data-layout="game-control-panel"]');
    const actionRail = page.locator('[data-layout="game-action-rail"]');
    const keypadRail = page.locator('[data-layout="game-keypad-rail"]');

    await expect(boardFrame).toBeVisible({ timeout: 5000 });
    await expect(navRail).toBeVisible();
    await expect(controlPanel).toBeVisible();
    await expect(actionRail).toBeVisible();
    await expect(keypadRail).toBeVisible();

    for (const vp of [
      { width: 1024, height: 640 },
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      const navBox = await navRail.boundingBox();
      const boardBox = await boardFrame.boundingBox();
      const actionBox = await actionRail.boundingBox();
      const keypadBox = await keypadRail.boundingBox();
      expect(navBox).not.toBeNull();
      expect(boardBox).not.toBeNull();
      expect(actionBox).not.toBeNull();
      expect(keypadBox).not.toBeNull();

      // Strict horizontal order: Left Nav -> Board -> Action Strip -> 1-9 Stack
      expect(navBox!.x + navBox!.width).toBeLessThanOrEqual(boardBox!.x + 1);
      expect(boardBox!.x + boardBox!.width).toBeLessThanOrEqual(actionBox!.x + 1);
      expect(actionBox!.x + actionBox!.width).toBeLessThanOrEqual(keypadBox!.x + 1);

      // Exact height and top/bottom alignment with the square board
      expect(Math.abs(boardBox!.width - boardBox!.height)).toBeLessThanOrEqual(2);
      expect(Math.abs(navBox!.height - boardBox!.height)).toBeLessThanOrEqual(2);
      expect(Math.abs(actionBox!.height - boardBox!.height)).toBeLessThanOrEqual(2);
      expect(Math.abs(keypadBox!.height - boardBox!.height)).toBeLessThanOrEqual(2);
      expect(Math.abs(navBox!.y - boardBox!.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(actionBox!.y - boardBox!.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(keypadBox!.y - boardBox!.y)).toBeLessThanOrEqual(2);

      // Everything stays completely inside viewport without scrollbars
      expect(boardBox!.y).toBeGreaterThanOrEqual(0);
      expect(boardBox!.y + boardBox!.height).toBeLessThanOrEqual(vp.height + 1);
      expect(navBox!.y + navBox!.height).toBeLessThanOrEqual(vp.height + 1);
      expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(vp.height + 1);
      expect(keypadBox!.y + keypadBox!.height).toBeLessThanOrEqual(vp.height + 1);

      const scrollDims = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(scrollDims.scrollHeight).toBeLessThanOrEqual(scrollDims.innerHeight + 1);
      expect(scrollDims.scrollWidth).toBeLessThanOrEqual(scrollDims.innerWidth + 1);
    }

    // 3. Selecting a keypad number (1-9 horizontal stack) and opening Hint card keeps 1280x720 & 1440x900 scroll-free
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('#kbd-col-5').click();
    await expect(page.locator('#kbd-col-5')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#ctrl-hint').click();
    await expect(page.getByRole('button', { name: /自动填入推荐值|执行排除/ })).toBeVisible({ timeout: 3000 });
    const afterHintScroll = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(afterHintScroll.scrollHeight).toBeLessThanOrEqual(afterHintScroll.innerHeight + 1);
    expect(afterHintScroll.scrollWidth).toBeLessThanOrEqual(afterHintScroll.innerWidth + 1);
  });
});
