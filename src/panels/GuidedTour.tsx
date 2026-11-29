// "Start here": one-click steps through what MINERVA does, for first-time users.

import { useState } from 'react';
import { api } from '../api.ts';
import { errorMessage } from '../format.ts';

export type TourTarget = 'map' | 'globe' | 'incidents' | 'design' | 'assess';

interface Step {
  icon: string;
  title: string;
  text: string;
  action: string;
  run: () => Promise<unknown> | void;
}

export function GuidedTour({ onNavigate, onError }: { onNavigate: (target: TourTarget) => void; onError: (message: string) => void }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return window.localStorage.getItem('minerva.tour.hidden') === '1';
    } catch {
      return false;
    }
  });
  const [done, setDone] = useState<Set<number>>(new Set());
  if (hidden) {
    return (
      <button className="btn small tour-show" onClick={() => setHidden(false)}>
        Show the guided tour
      </button>
    );
  }
  const steps: Step[] = [
    {
      icon: '▶',
      title: 'Run the exercise',
      text: 'Real Galileo, EPN and Copernicus data drive a 10-minute satellite network exercise.',
      action: 'Run at 30×',
      run: async () => {
        await api.control('speed', { speed: 30 });
        await api.control('run');
      },
    },
    {
      icon: '⚡',
      title: 'Launch an attack',
      text: 'DDoS, ransomware, a KA-SAT-style terminal wipe, GNSS jamming or spoofing — watch services and critical functions fall.',
      action: 'Open the threat library',
      run: () => onNavigate('incidents'),
    },
    {
      icon: '🗺',
      title: 'See it on the map',
      text: 'Links, satellites, jamming zones and knocked-out stations on an offline OpenStreetMap basemap.',
      action: 'Open the World Map',
      run: () => onNavigate('map'),
    },
    {
      icon: '🛰',
      title: 'Copernicus at any point',
      text: 'Click anywhere on the map for the latest Sentinel-2 image of that place.',
      action: 'Try it on the map',
      run: () => onNavigate('map'),
    },
    {
      icon: '🌍',
      title: 'Orbits in 3-D',
      text: 'CesiumJS globe with the official Galileo almanac and the LEO/MEO network.',
      action: 'Open the globe',
      run: () => onNavigate('globe'),
    },
    {
      icon: '✎',
      title: 'Design your network',
      text: 'Place a new gateway by clicking the map, enable OSNMA, set the cost of downtime.',
      action: 'Open the editor',
      run: () => onNavigate('design'),
    },
    {
      icon: '▦',
      title: 'Compare architectures',
      text: 'Ten configurations on identical traffic, weather and attacks — then export the NIS2 evidence pack.',
      action: 'Run the assessment',
      run: async () => {
        onNavigate('assess');
        await api.runAssessment();
      },
    },
  ];
  return (
    <section className="tour" aria-label="Guided tour">
      <header>
        <h3 className="section">Start here — 7 steps, about 5 minutes</h3>
        <button
          className="btn small"
          onClick={() => {
            setHidden(true);
            try {
              window.localStorage.setItem('minerva.tour.hidden', '1');
            } catch {
              /* storage unavailable: hide for this session only */
            }
          }}
        >
          Hide
        </button>
      </header>
      <ol className="tour-steps">
        {steps.map((step, index) => (
          <li key={step.title} className={done.has(index) ? 'done' : ''}>
            <span className="tour-icon" aria-hidden="true">
              {done.has(index) ? '✓' : step.icon}
            </span>
            <div className="tour-body">
              <strong>
                {index + 1}. {step.title}
              </strong>
              <span className="faint">{step.text}</span>
            </div>
            <button
              className="btn small primary"
              onClick={() => {
                setDone((current) => new Set(current).add(index));
                Promise.resolve(step.run()).catch((error: unknown) => onError(errorMessage(error)));
              }}
            >
              {step.action}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
