/**
 * FlowSync Landing Page - Interactive Components
 * Handles sticky navbar, testimonial carousel, FAQ accordion, and mobile menu
 */

document.addEventListener('DOMContentLoaded', () => {
  initStickyNavbar();
  initMobileMenu();
  initTestimonialsCarousel();
  initFaqAccordion();
});

/**
 * Sticky Navbar with scroll effect
 * Adds shadow when scrolled, removes when at top
 */
function initStickyNavbar() {
  const navbar = document.querySelector('.navbar');
  let lastScrollY = window.scrollY;

  window.addEventListener('scroll', () => {
    const currentScrollY = window.scrollY;

    // Add/remove scrolled class for shadow effect
    if (currentScrollY > 10) {
      navbar.classList.add('scrolled');
    } else {
      navbar.classList.remove('scrolled');
    }

    lastScrollY = currentScrollY;
  }, { passive: true });
}

/**
 * Mobile Navigation Toggle
 * Opens/closes mobile menu with hamburger animation
 */
function initMobileMenu() {
  const navToggle = document.querySelector('.nav-toggle');
  const navMenu = document.querySelector('.nav-menu');
  const navLinks = document.querySelectorAll('.nav-link');

  if (!navToggle || !navMenu) return;

  // Toggle menu on button click
  navToggle.addEventListener('click', () => {
    const isExpanded = navToggle.getAttribute('aria-expanded') === 'true';

    navToggle.classList.toggle('active');
    navMenu.classList.toggle('active');
    navToggle.setAttribute('aria-expanded', !isExpanded);

    // Trap focus in menu when open
    if (!isExpanded) {
      navLinks[0]?.focus();
    }
  });

  // Close menu when clicking a link
  navLinks.forEach(link => {
    link.addEventListener('click', () => {
      navToggle.classList.remove('active');
      navMenu.classList.remove('active');
      navToggle.setAttribute('aria-expanded', 'false');
    });
  });

  // Close menu when clicking outside
  document.addEventListener('click', (e) => {
    if (!navMenu.contains(e.target) && !navToggle.contains(e.target)) {
      navToggle.classList.remove('active');
      navMenu.classList.remove('active');
      navToggle.setAttribute('aria-expanded', 'false');
    }
  });

  // Close menu on escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && navMenu.classList.contains('active')) {
      navToggle.classList.remove('active');
      navMenu.classList.remove('active');
      navToggle.setAttribute('aria-expanded', 'false');
      navToggle.focus();
    }
  });
}

/**
 * Testimonials Carousel
 * Handles slide navigation with prev/next buttons and dot indicators
 * Auto-advances every 6 seconds
 */
function initTestimonialsCarousel() {
  const track = document.querySelector('.testimonials-track');
  const testimonialItems = document.querySelectorAll('.testimonial-item');
  const prevBtn = document.querySelector('.testimonials-prev');
  const nextBtn = document.querySelector('.testimonials-next');
  const dots = document.querySelectorAll('.testimonials-dot');

  if (!track || testimonialItems.length === 0) return;

  let currentIndex = 0;
  const totalSlides = testimonialItems.length;
  let autoPlayInterval;

  /**
   * Go to a specific slide
   * @param {number} index - Slide index to navigate to
   */
  function goToSlide(index) {
    // Wrap around if needed
    if (index < 0) index = totalSlides - 1;
    if (index >= totalSlides) index = 0;

    currentIndex = index;

    // Update track position
    track.style.transform = `translateX(-${currentIndex * 100}%)`;

    // Update active states for slides
    testimonialItems.forEach((item, i) => {
      item.classList.toggle('active', i === currentIndex);
    });

    // Update dots
    dots.forEach((dot, i) => {
      dot.classList.toggle('active', i === currentIndex);
      dot.setAttribute('aria-selected', i === currentIndex);
    });

    // Update button states
    prevBtn.disabled = currentIndex === 0;
    nextBtn.disabled = currentIndex === totalSlides - 1;
  }

  /**
   * Go to next slide
   */
  function goToNext() {
    goToSlide(currentIndex + 1);
  }

  /**
   * Go to previous slide
   */
  function goToPrev() {
    goToSlide(currentIndex - 1);
  }

  /**
   * Start auto-play
   */
  function startAutoPlay() {
    autoPlayInterval = setInterval(goToNext, 6000);
  }

  /**
   * Stop auto-play
   */
  function stopAutoPlay() {
    clearInterval(autoPlayInterval);
  }

  // Event listeners for navigation buttons
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      goToPrev();
      stopAutoPlay();
      startAutoPlay();
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      goToNext();
      stopAutoPlay();
      startAutoPlay();
    });
  }

  // Event listeners for dot navigation
  dots.forEach((dot, index) => {
    dot.addEventListener('click', () => {
      goToSlide(index);
      stopAutoPlay();
      startAutoPlay();
    });
  });

  // Keyboard navigation
  track.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      goToPrev();
      stopAutoPlay();
      startAutoPlay();
    } else if (e.key === 'ArrowRight') {
      goToNext();
      stopAutoPlay();
      startAutoPlay();
    }
  });

  // Pause on hover
  const carousel = document.querySelector('.testimonials-carousel');
  if (carousel) {
    carousel.addEventListener('mouseenter', stopAutoPlay);
    carousel.addEventListener('mouseleave', startAutoPlay);
  }

  // Start auto-play initially
  startAutoPlay();
}

/**
 * FAQ Accordion
 * Handles expand/collapse functionality for FAQ items
 * Only one item can be expanded at a time
 */
function initFaqAccordion() {
  const faqItems = document.querySelectorAll('.faq-item');

  if (faqItems.length === 0) return;

  faqItems.forEach(item => {
    const header = item.querySelector('.faq-header');

    if (!header) return;

    header.addEventListener('click', () => {
      const isActive = item.classList.contains('active');
      const isExpanded = header.getAttribute('aria-expanded') === 'true';

      // Close all other items
      faqItems.forEach(otherItem => {
        if (otherItem !== item && otherItem.classList.contains('active')) {
          otherItem.classList.remove('active');
          const otherHeader = otherItem.querySelector('.faq-header');
          if (otherHeader) {
            otherHeader.setAttribute('aria-expanded', 'false');
          }
        }
      });

      // Toggle current item
      item.classList.toggle('active', !isActive);
      header.setAttribute('aria-expanded', !isExpanded);
    });
  });

  // Keyboard support for FAQ items
  faqItems.forEach(item => {
    const header = item.querySelector('.faq-header');
    if (!header) return;

    header.addEventListener('keydown', (e) => {
      const allHeaders = Array.from(document.querySelectorAll('.faq-header'));
      const currentIndex = allHeaders.indexOf(header);

      switch (e.key) {
        case 'Enter':
        case ' ':
          e.preventDefault();
          header.click();
          break;

        case 'ArrowDown':
          e.preventDefault();
          const nextHeader = allHeaders[currentIndex + 1];
          if (nextHeader) nextHeader.focus();
          break;

        case 'ArrowUp':
          e.preventDefault();
          const prevHeader = allHeaders[currentIndex - 1];
          if (prevHeader) prevHeader.focus();
          break;

        case 'Home':
          e.preventDefault();
          allHeaders[0]?.focus();
          break;

        case 'End':
          e.preventDefault();
          allHeaders[allHeaders.length - 1]?.focus();
          break;
      }
    });
  });
}

/**
 * Smooth scroll for anchor links
 * Provides smooth scrolling behavior with offset for fixed navbar
 */
(function smoothScroll() {
  const navbarHeight = document.querySelector('.nav_toggle')?.offsetHeight || 70;

  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
      const href = this.getAttribute('href');

      // Ignore empty href or href="#"
      if (!href || href === '#') return;

      const target = document.querySelector(href);

      if (target) {
        e.preventDefault();

        const targetPosition = target.getBoundingClientRect().top + window.pageYOffset - navbarHeight;

        window.scrollTo({
          top: targetPosition,
          behavior: 'smooth'
        });

        // Set focus for accessibility
        target.setAttribute('tabindex', '-1');
        target.focus();
      }
    });
  });
})();

/**
 * Intersection Observer for scroll animations
 * Adds fade-in animations to elements as they scroll into view
 */
(function scrollAnimations() {
  const animatedElements = document.querySelectorAll(
    '.bento-item, .pricing-card, .section-header, .faq-item'
  );

  if (!IntersectionObserver) return;

  const observerOptions = {
    threshold: 0.1,
    rootMargin: '0px 0px -50px 0px'
  };

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry, index) => {
      if (entry.isIntersecting) {
        // Add staggered delay for multiple elements
        setTimeout(() => {
          entry.target.style.opacity = '1';
          entry.target.style.transform = 'translateY(0)';
        }, index * 50);

        observer.unobserve(entry.target);
      }
    });
  }, observerOptions);

  animatedElements.forEach(el => {
    // Set initial state
    el.style.opacity = '0';
    el.style.transform = 'translateY(20px)';
    el.style.transition = 'opacity 0.6s ease, transform 0.6s ease';

    observer.observe(el);
  });
})();

/**
 * CTA Button Click Handler
 * Simple interaction feedback for CTA buttons
 */
(function ctaButtons() {
  const ctaButtons = document.querySelectorAll('.btn-primary, .cta .btn');

  ctaButtons.forEach(btn => {
    btn.addEventListener('click', (e) => {
      // If it's an anchor link, let it navigate normally
      if (btn.getAttribute('href')?.startsWith('#')) return;

      // Otherwise, add click feedback
      btn.style.transform = 'scale(0.95)';
      setTimeout(() => {
        btn.style.transform = '';
      }, 100);
    });
  });
})();