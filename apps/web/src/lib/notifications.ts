export interface WicketAlertBall {
  batter: string;
  bowler: string;
  wicketType: string | null;
}

/**
 * Displays a local browser wicket notification through the active Service Worker
 * registration when available, falling back safely and never throwing.
 */
export async function showWicketNotification(ball: WicketAlertBall): Promise<void> {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }

    const title = 'WICKET!';
    const options: NotificationOptions = {
      body: `${ball.batter} out (${ball.wicketType ?? 'out'}) b ${ball.bowler}`,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: 'krikbuzz-wicket',
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return;
      }
    }

    new Notification(title, options);
  } catch {
    // Notification errors must never interrupt ball rendering or live updates
  }
}
