function startHeroSlideshow(hero, translate) {
  const doc = hero.ownerDocument;
  const view = doc.defaultView;
  const frame = hero.querySelector('.feature');
  const slides = [null, ...JSON.parse(hero.dataset.heroSlides || '[]')];
  if (slides.length < 2) return;
  const motion = view.matchMedia('(prefers-reduced-motion: reduce)');
  const controls = doc.createElement('div');
  controls.className = 'hero-slide-controls';
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', translate('Slajdovi u zaglavlju', 'Hero slides'));
  controls.innerHTML = `<button type="button" data-slide-step="-1">‹</button>
    <button type="button" data-slide-toggle></button>
    <button type="button" data-slide-step="1">›</button>`;
  const toggle = controls.querySelector('[data-slide-toggle]');
  controls.querySelector('[data-slide-step="-1"]').setAttribute('aria-label', translate('Prethodna slika', 'Previous image'));
  controls.querySelector('[data-slide-step="1"]').setAttribute('aria-label', translate('Sledeća slika', 'Next image'));
  let autoplay = !motion.matches;
  let index = 0;
  let revision = 0;
  let activeImage;
  let timer;

  function schedule() {
    clearTimeout(timer);
    if (autoplay) timer = setTimeout(() => {
      if (!doc.defaultView) return;
      if (!doc.hidden && hero.getBoundingClientRect().bottom > 0) showSlide(1);
      else schedule();
    }, 7000);
  }

  function setAutoplay(enabled) {
    autoplay = enabled;
    toggle.setAttribute('aria-label', autoplay ? translate('Pauziraj smenu slika', 'Pause slideshow') : translate('Pokreni smenu slika', 'Play slideshow'));
    toggle.textContent = autoplay ? 'Ⅱ' : '▶';
    schedule();
  }

  async function showSlide(step) {
    clearTimeout(timer);
    const request = ++revision;
    index = (index + step + slides.length) % slides.length;
    const slide = slides[index];
    let image;
    if (slide) {
      image = doc.createElement('img');
      image.className = 'hero-slide-image';
      image.alt = '';
      if (slide.srcset) {
        image.sizes = '(max-width: 480px) 384px, 100vw';
        image.srcset = slide.srcset;
      }
      image.src = slide.src;
      try {
        await image.decode();
      } catch {
        if (request === revision) schedule();
        return;
      }
    }
    if (request !== revision) return;
    const previous = activeImage;
    activeImage = image;
    if (image) frame.append(image);
    const animated = image || previous;
    if (animated && !motion.matches) {
      const animation = animated.animate({opacity:image ? [0,1] : [1,0]}, {duration:500});
      animation.onfinish = () => previous?.remove();
    } else previous?.remove();
    schedule();
  }

  controls.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button === toggle) setAutoplay(!autoplay);
    else {
      setAutoplay(false);
      showSlide(Number(button.dataset.slideStep));
    }
  });
  motion.addEventListener('change', event => setAutoplay(!event.matches));
  hero.append(controls);
  setAutoplay(autoplay);
}
