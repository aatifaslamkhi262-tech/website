'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Sparkles, ArrowRight } from 'lucide-react';

interface Slide {
  id: number;
  image: string;
  mobileImage?: string;
  badge: string;
  title: string;
  subtitle: string;
  ctaText: string;
  link: string;
}

const SLIDES: Slide[] = [
  {
    id: 0,
    image: '/images/hero1.webp',
    mobileImage: '/images/hero1-mobile.webp',
    badge: 'Official Gaming Store',
    title: 'PlayStation 5 & Xbox Series X Consoles',
    subtitle: 'Next-Gen 4K gaming consoles with official warranty, verified serial numbers, and 24-hour nationwide delivery.',
    ctaText: 'Explore Consoles',
    link: '/category/consoles',
  },
  {
    id: 1,
    image: '/images/hero2.webp',
    badge: 'Pre-Owned & Sealed Game CDs',
    title: 'PS5 & PS4 Game Disc Collection',
    subtitle: 'Tested, sanitized, and guaranteed authentic gaming CDs. Trade-in options and instant delivery across Pakistan.',
    ctaText: 'Browse Game CDs',
    link: '/category/games',
  },
  {
    id: 2,
    image: '/images/hero3.webp',
    badge: 'Official Sony & Gaming Gear',
    title: 'DualSense Controllers & Accessories',
    subtitle: 'Elevate your gaming with original wireless controllers, PULSE 3D headsets, faceplates, and digital cards.',
    ctaText: 'Shop Accessories',
    link: '/category/accessories',
  },
];

interface HeroCarouselProps {
  onCategorySelect?: (categoryId: string) => void;
}

export const HeroCarousel: React.FC<HeroCarouselProps> = () => {
  const [currentSlide, setCurrentSlide] = useState(0);
  const [preloadSecondary, setPreloadSecondary] = useState(false);

  // Auto-play carousel every 8 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentSlide(prev => (prev + 1) % SLIDES.length);
    }, 8000);
    return () => clearInterval(timer);
  }, []);

  // Preload secondary slides after initial LCP finishes so slide transitions have zero blank flash
  useEffect(() => {
    const t = setTimeout(() => setPreloadSecondary(true), 1500);
    return () => clearTimeout(t);
  }, []);

  const nextSlide = () => setCurrentSlide(prev => (prev + 1) % SLIDES.length);
  const prevSlide = () => setCurrentSlide(prev => (prev - 1 + SLIDES.length) % SLIDES.length);

  return (
    <div className="relative w-full rounded-3xl overflow-hidden shadow-lg border border-slate-200/80 mb-6 bg-slate-900 group">
      {/* Aspect Ratio Container */}
      <div className="relative aspect-[16/9] sm:aspect-[20/9] lg:aspect-[22/9] min-h-[215px] sm:min-h-[340px]">
        {SLIDES.map((slide, idx) => {
          const isActive = idx === currentSlide;
          // Slide 0 renders in initial SSR HTML for instant LCP; secondary slides mount after idle or when active
          if (idx !== 0 && !isActive && !preloadSecondary) return null;

          return (
            <div
              key={slide.id}
              className={`absolute inset-0 ${
                idx === 0 ? '' : 'transition-opacity duration-500 ease-in-out'
              } ${
                isActive ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              {/* Pre-optimized WebP Background Image (0ms VPS CPU transcoding, instant LCP on Slide 0) */}
              {slide.mobileImage ? (
                <picture className="block w-full h-full">
                  <source
                    media="(max-width: 640px)"
                    srcSet={slide.mobileImage}
                    type="image/webp"
                  />
                  <img
                    src={slide.image}
                    alt={slide.title}
                    width={1280}
                    height={714}
                    loading="eager"
                    decoding="sync"
                    fetchPriority="high"
                    className="w-full h-full object-cover object-right sm:object-center"
                  />
                </picture>
              ) : (
                <img
                  src={slide.image}
                  alt={slide.title}
                  width={1280}
                  height={714}
                  loading={isActive ? 'eager' : 'lazy'}
                  decoding="async"
                  className="w-full h-full object-cover object-right sm:object-center"
                />
              )}

              {/* Gradient Overlay for Crisp Text Contrast */}
              <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/70 to-transparent p-4 sm:p-8 md:p-10 flex flex-col justify-center max-w-2xl">
                {/* Badge */}
                <div className="inline-flex items-center gap-1.5 bg-blue-500/20 text-blue-300 border-blue-500/30 text-[9px] sm:text-xs font-bold px-2.5 py-0.5 rounded-full border mb-1 sm:mb-2 w-fit">
                  <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  <span>{slide.badge}</span>
                </div>

                {/* Title (Instant paint without delay for fast LCP) */}
                <h2 className="text-base sm:text-2xl md:text-3xl font-extrabold text-white tracking-tight leading-snug sm:leading-tight mb-1 sm:mb-2 drop-shadow-sm line-clamp-2">
                  {slide.title}
                </h2>

                {/* Subtitle */}
                <p className="text-[11px] sm:text-sm text-slate-300 font-normal line-clamp-1 sm:line-clamp-2 mb-2 sm:mb-4 max-w-xl">
                  {slide.subtitle}
                </p>

                {/* CTA Row */}
                <div className="flex flex-wrap items-center gap-3 z-20">
                  <Link
                    href={slide.link}
                    onClick={() => {
                      const filterSection = document.getElementById('category-filter-section');
                      if (filterSection) {
                        filterSection.scrollIntoView({ behavior: 'smooth' });
                      }
                    }}
                    className="inline-flex items-center gap-1.5 bg-[#0070D1] hover:bg-blue-700 active:scale-98 text-white font-bold text-[11px] sm:text-sm px-3.5 py-1.5 sm:px-5 sm:py-2.5 rounded-lg sm:rounded-xl shadow-md w-fit cursor-pointer"
                  >
                    <span>{slide.ctaText}</span>
                    <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </Link>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Navigation Arrows (Desktop & Tablet) */}
      <button
        onClick={prevSlide}
        type="button"
        aria-label="Previous Slide"
        className="hidden sm:flex items-center justify-center absolute left-3 top-1/2 -translate-y-1/2 z-20 bg-slate-900/60 hover:bg-slate-900 text-white p-2 rounded-full border border-white/10 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
        title="Previous Slide"
      >
        <ChevronLeft className="w-5 h-5" />
      </button>

      <button
        onClick={nextSlide}
        type="button"
        aria-label="Next Slide"
        className="hidden sm:flex items-center justify-center absolute right-3 top-1/2 -translate-y-1/2 z-20 bg-slate-900/60 hover:bg-slate-900 text-white p-2 rounded-full border border-white/10 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
        title="Next Slide"
      >
        <ChevronRight className="w-5 h-5" />
      </button>

      {/* Carousel Dot Indicators */}
      <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1">
        {SLIDES.map((_, idx) => (
          <button
            key={idx}
            type="button"
            aria-label={`Go to slide ${idx + 1}`}
            onClick={() => setCurrentSlide(idx)}
            className="min-w-[24px] min-h-[24px] flex items-center justify-center cursor-pointer"
          >
            <span
              className={`h-2 rounded-full transition-all block ${
                idx === currentSlide ? 'w-6 bg-[#0070D1]' : 'w-2 bg-white/60 hover:bg-white'
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
};
