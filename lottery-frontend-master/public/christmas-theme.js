(() => {
  if (window.location.pathname.startsWith('/admin')) return;
  const preferenceKey = 'xsmb-christmas-snow-off';
  class ChristmasTheme extends HTMLElement {
    connectedCallback() {
      if (this.started) return;
      this.started = true;
      this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.mobile = window.matchMedia('(max-width: 640px)');
      try { this.userOff = localStorage.getItem(preferenceKey) === '1'; } catch { this.userOff = false; }
      this.className = 'christmas-theme';
      this.snow = document.createElement('div');
      this.snow.className = 'christmas-snow'; this.snow.setAttribute('aria-hidden', 'true');
      this.append(this.snow);
      for (const [position, icon] of [['left', '🎄'], ['right', '🔔']]) {
        const ornament = document.createElement('span'); ornament.className = 'christmas-ornament christmas-ornament-' + position;
        ornament.textContent = icon; ornament.setAttribute('aria-hidden', 'true'); this.append(ornament);
      }
      this.button = document.createElement('button'); this.button.type = 'button'; this.button.className = 'christmas-snow-toggle';
      this.button.innerHTML = '<span aria-hidden="true">❄</span>';
      this.button.addEventListener('click', () => {
        this.userOff = !this.userOff;
        try { localStorage.setItem(preferenceKey, this.userOff ? '1' : '0'); } catch {}
        this.updateState();
      });
      this.append(this.button);
      this.updateState = () => {
        const enabled = !this.userOff && !this.motion.matches;
        this.dataset.snow = enabled ? 'on' : 'off';
        this.button.disabled = this.motion.matches;
        const label = this.motion.matches ? 'Tuyết đã tắt theo cài đặt giảm chuyển động' : enabled ? 'Tắt hiệu ứng tuyết rơi' : 'Bật hiệu ứng tuyết rơi';
        this.button.setAttribute('aria-label', label); this.button.title = label;
        this.button.setAttribute('aria-pressed', String(enabled));
      };
      this.makeSnow = () => {
        this.snow.replaceChildren();
        const count = this.mobile.matches ? 14 : 30;
        for (let i = 0; i < count; i++) {
          const flake = document.createElement('span'); flake.className = 'christmas-flake'; flake.textContent = i % 5 === 0 ? '❄' : '•';
          flake.style.cssText = `--x:${(i * 37.7) % 100}%;--size:${8 + (i * 7) % 8}px;--duration:${12 + i % 11}s;--delay:-${(i * 3.7) % 23}s;--drift:${i % 2 ? 35 : -35}px;--opacity:${0.2 + (i % 4) * 0.09}`;
          this.snow.append(flake);
        }
      };
      this.visibility = () => { this.dataset.paused = document.hidden ? 'true' : 'false'; };
      this.storage = event => { if (event.key === preferenceKey) { this.userOff = event.newValue === '1'; this.updateState(); } };
      this.motion.addEventListener('change', this.updateState); this.mobile.addEventListener('change', this.makeSnow);
      document.addEventListener('visibilitychange', this.visibility); window.addEventListener('storage', this.storage);
      this.makeSnow(); this.updateState(); this.visibility();
      const decorate = () => {
        const logo = document.querySelector('.landing-page nav a img')?.closest('a') || document.querySelector('.app-shell .topbar .brand');
        if (!logo) return false;
        this.badge = document.createElement('span'); this.badge.className = 'christmas-logo-badge'; this.badge.textContent = '🎄 ✨'; this.badge.setAttribute('aria-hidden', 'true'); logo.append(this.badge);
        return true;
      };
      if (!decorate()) {
        this.observer = new MutationObserver(() => { if (decorate()) this.observer.disconnect(); });
        this.observer.observe(document.body, { childList: true, subtree: true });
      }
    }
    disconnectedCallback() {
      this.motion?.removeEventListener('change', this.updateState); this.mobile?.removeEventListener('change', this.makeSnow);
      document.removeEventListener('visibilitychange', this.visibility); window.removeEventListener('storage', this.storage);
      this.observer?.disconnect(); this.badge?.remove(); this.replaceChildren(); this.started = false;
    }
  }
  if (!customElements.get('xsmb-christmas')) customElements.define('xsmb-christmas', ChristmasTheme);
  if (!document.querySelector('xsmb-christmas')) document.body.append(document.createElement('xsmb-christmas'));
})();
