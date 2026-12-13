'use client'

import { useState } from 'react'
import { PiCheck } from 'react-icons/pi'
import { SectionTitle, StartLink } from './ui'
import styles from './landing.module.css'

const PERIODS = [
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' },
]

function PricingCard({ tier, period }) {
  const { key, name, description, offers, features, featured } = tier
  const offer = offers?.[period]
  const titleId = `pricing-plan-${key}`

  return (
    <article className={styles.plan} data-featured={featured || undefined} aria-labelledby={titleId}>
      <div className={styles.planBody}>
        <div className={styles.planHeading}>
          <h3 id={titleId} className={styles.heading6}>{name}</h3>
          {featured && <span className={styles.planBadge}>Value plan</span>}
        </div>
        <p className={styles.planDescription}>{description}</p>
        <div className={styles.price}>
          <strong>{offer?.price ?? 'Custom'}</strong>
          {offer && <span>{period === 'yearly' ? '/ year' : '/ month'}</span>}
        </div>
        <p className={styles.priceNote}>
          {!offer ? 'Talk to us about your needs' : offer.withinRecurringLimit ? 'Billed ' + period : 'Yearly checkout unavailable'}
        </p>
        <ul role="list">
          {features.map((feature) => <li key={feature}><PiCheck aria-hidden="true" />{feature}</li>)}
        </ul>
      </div>
      <div className={styles.planAction}>
        {!offer ? (
          <a href="mailto:sales@opprine.com?subject=Enterprise%20plan" className={styles.button}>Contact sales</a>
        ) : offer.withinRecurringLimit ? (
          <StartLink>Get started with {name}</StartLink>
        ) : (
          <p className={styles.planAvailability}>Choose monthly billing for {name}.</p>
        )}
      </div>
    </article>
  )
}

export default function Pricing({ tiers, yearlySavings }) {
  const [period, setPeriod] = useState('monthly')

  return (
    <section id="pricing" className={`${styles.wrap} ${styles.section} ${styles.pricing}`} aria-labelledby="pricing-title">
      <SectionTitle id="pricing-title" label="Pricing" title="Choose a plan for your workspace">
        Every plan includes a private client portal, milestones, file delivery and approvals.
      </SectionTitle>
      <div role="group" aria-label="Billing period" className={styles.planPeriods}>
        {PERIODS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={period === key} onClick={() => setPeriod(key)}>
            {label}
            {key === 'yearly' && yearlySavings > 0 && (
              <span className={styles.savingsBadge}>Up to {yearlySavings}% off</span>
            )}
          </button>
        ))}
      </div>
      <div className={styles.plans}>
        {tiers.map((tier) => <PricingCard key={tier.key} tier={tier} period={period} />)}
      </div>
    </section>
  )
}
