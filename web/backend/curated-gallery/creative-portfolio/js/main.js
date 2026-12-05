/**
 * Portfolio Website - Main JavaScript
 * Handles navigation, smooth scrolling, animations, and form validation
 */

(function() {
  'use strict';

  // DOM Elements
  const header = document.getElementById('header');
  const menuToggle = document.getElementById('menuToggle');
  const navList = document.getElementById('navList');
  const navLinks = document.querySelectorAll('.nav-link');
  const contactForm = document.getElementById('contactForm');
  const formSuccess = document.getElementById('formSuccess');

  // ============================================
  // Header Scroll Effect
  // ============================================
  let lastScroll = 0;

  function handleScroll() {
    const currentScroll = window.pageYOffset;

    if (currentScroll > 50) {
      header.classList.add('scrolled');
    } else {
      header.classList.remove('scrolled');
    }

    lastScroll = currentScroll;
  }

  window.addEventListener('scroll', handleScroll, { passive: true });

  // ============================================
  // Mobile Navigation Toggle
  // ============================================
  function toggleMenu() {
    const isActive = menuToggle.classList.toggle('active');
    navList.classList.toggle('active');
    menuToggle.setAttribute('aria-expanded', isActive);
    document.body.style.overflow = isActive ? 'hidden' : '';
  }

  function closeMenu() {
    menuToggle.classList.remove('active');
    navList.classList.remove('active');
    menuToggle.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }

  menuToggle.addEventListener('click', toggleMenu);

  // Close menu when clicking on a nav link
  navLinks.forEach(link => {
    link.addEventListener('click', closeMenu);
  });

  // Close menu on escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && navList.classList.contains('active')) {
      closeMenu();
    }
  });

  // ============================================
  // Active Navigation on Scroll
  // ============================================
  const sections = document.querySelectorAll('section[id]');

  function updateActiveNav() {
    const scrollPosition = window.pageYOffset + 150;

    sections.forEach(section => {
      const sectionTop = section.offsetTop;
      const sectionHeight = section.offsetHeight;
      const sectionId = section.getAttribute('id');
      const correspondingNavLink = Array.from(navLinks)
        .find(link => link.getAttribute('href') === `#${sectionId}`);

      if (correspondingNavLink) {
        if (scrollPosition >= sectionTop && scrollPosition < sectionTop + sectionHeight) {
          navLinks.forEach(link => link.classList.remove('active'));
          correspondingNavLink.classList.add('active');
        }
      }
    });
  }

  window.addEventListener('scroll', updateActiveNav, { passive: true });

  // ============================================
  // Smooth Scroll for Navigation Links
  // ============================================
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function(e) {
      const targetId = this.getAttribute('href');

      if (targetId === '#') return;

      const targetElement = document.querySelector(targetId);

      if (targetElement) {
        e.preventDefault();

        const headerOffset = 80;
        const elementPosition = targetElement.getBoundingClientRect().top;
        const offsetPosition = elementPosition + window.pageYOffset - headerOffset;

        window.scrollTo({
          top: offsetPosition,
          behavior: 'smooth'
        });
      }
    });
  });

  // ============================================
  // Scroll Animations (Fade In)
  // ============================================
  const fadeElements = document.querySelectorAll('.project-card, .fade-in');

  function checkFade() {
    const triggerBottom = window.innerHeight * 0.85;

    fadeElements.forEach(element => {
      const elementTop = element.getBoundingClientRect().top;

      if (elementTop < triggerBottom) {
        element.classList.add('visible');
      }
    });
  }

  // Initial check
  checkFade();

  // Check on scroll with passive listener
  window.addEventListener('scroll', checkFade, { passive: true });

  // Staggered animation delay for project cards
  const projectCards = document.querySelectorAll('.project-card');
  projectCards.forEach((card, index) => {
    card.style.transitionDelay = `${index * 0.1}s`;
  });

  // ============================================
  // Contact Form Validation
  // ============================================
  function validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  function showError(input, errorId) {
    const inputElement = document.getElementById(input);
    const errorElement = document.getElementById(errorId);

    inputElement.classList.add('error');
    errorElement.classList.add('visible');
  }

  function clearError(input, errorId) {
    const inputElement = document.getElementById(input);
    const errorElement = document.getElementById(errorId);

    inputElement.classList.remove('error');
    errorElement.classList.remove('visible');
  }

  function validateForm() {
    let isValid = true;
    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const message = document.getElementById('message').value.trim();

    // Validate name
    if (!name) {
      showError('name', 'nameError');
      isValid = false;
    } else {
      clearError('name', 'nameError');
    }

    // Validate email
    if (!email || !validateEmail(email)) {
      showError('email', 'emailError');
      isValid = false;
    } else {
      clearError('email', 'emailError');
    }

    // Validate message
    if (!message) {
      showError('message', 'messageError');
      isValid = false;
    } else {
      clearError('message', 'messageError');
    }

    return isValid;
  }

  // Clear errors on input
  document.querySelectorAll('.form-input, .form-textarea').forEach(input => {
    input.addEventListener('input', function() {
      this.classList.remove('error');
      const errorElement = document.getElementById(`${this.id}Error`);
      if (errorElement) {
        errorElement.classList.remove('visible');
      }
    });
  });

  // Form submission
  if (contactForm) {
    contactForm.addEventListener('submit', function(e) {
      e.preventDefault();

      if (validateForm()) {
        // Hide form and show success message
        contactForm.style.display = 'none';
        formSuccess.classList.add('visible');
      }
    });
  }

  // ============================================
  // Initialize
  // ============================================
  function init() {
    // Set initial active nav based on scroll position
    updateActiveNav();

    // Initial fade check
    checkFade();
  }

  // Run on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
