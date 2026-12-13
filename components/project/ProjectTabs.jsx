'use client'

import { useState } from 'react'
import { MessageSquare, FileText, Receipt } from 'lucide-react'
import UpdatesTab from './UpdatesTab'
import FilesTab from './FilesTab'
import InvoicesTab from '@/components/dashboard/invoices/InvoicesTab'

// Fail-closed: without a permissions prop, the Invoices tab stays hidden.
const DEFAULT_PERMISSIONS = {
  canViewInvoices: false,
  canCreateInvoices: false,
  canEditInvoices: false,
}

function TabButton({ tab, isActive, onSelect }) {
  const Icon = tab.icon
  return (
    <button
      type="button"
      role="tab"
      id={`tab-${tab.id}`}
      aria-selected={isActive}
      aria-controls={`panel-${tab.id}`}
      onClick={() => onSelect(tab.id)}
      className={`relative flex shrink-0 items-center gap-1.5 min-h-11 flex-1 justify-center px-2 py-3.5 sm:gap-2 sm:min-h-0 sm:flex-none sm:justify-start sm:px-3 text-xs font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fp-accent/50 ${
        isActive
          ? 'text-fp-accent'
          : 'text-fp-text-tertiary hover:text-fp-text-secondary'
      }`}
    >
      <Icon className="hidden h-3.5 w-3.5 sm:block" aria-hidden="true" />
      {tab.label}
      {tab.count > 0 && (
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums opacity-100 sm:rounded-none sm:bg-transparent sm:p-0 sm:text-[11px] sm:opacity-70 ${
            isActive ? 'bg-fp-accent-muted' : 'bg-fp-border/50'
          }`}
        >
          {tab.count}
        </span>
      )}
      {isActive && (
        <span className="absolute inset-x-2 bottom-0 sm:inset-x-3 h-0.5 rounded-full bg-fp-accent" />
      )}
    </button>
  )
}

export default function ProjectTabs({ project, permissions = DEFAULT_PERMISSIONS }) {
  const [activeTab, setActiveTab] = useState('updates')

  // The Invoices tab is omitted entirely (not just disabled) when the user
  // can't view invoices, so a contributor can't tell whether any exist.
  const tabs = [
    { id: 'updates', label: 'Updates', icon: MessageSquare, count: project.updates?.length ?? 0 },
    { id: 'files', label: 'Deliverables', icon: FileText, count: project.files?.length ?? 0 },
    permissions.canViewInvoices && {
      id: 'invoices',
      label: 'Invoices',
      icon: Receipt,
      count: project.invoices?.length ?? 0,
    },
  ].filter(Boolean)

  // Falls back to Updates if the stored tab was filtered out (e.g. role change).
  const currentTab = tabs.some((t) => t.id === activeTab) ? activeTab : 'updates'

  return (
    <div>
      <div
        role="tablist"
        aria-label="Project activity"
        className="flex items-center overflow-x-auto border-b border-fp-border px-1 sm:px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => (
          <TabButton
            key={tab.id}
            tab={tab}
            isActive={currentTab === tab.id}
            onSelect={setActiveTab}
          />
        ))}
      </div>

      <div
        role="tabpanel"
        id={`panel-${currentTab}`}
        aria-labelledby={`tab-${currentTab}`}
        className="p-4 sm:p-5"
      >
        {currentTab === 'updates' && <UpdatesTab project={project} permissions={permissions} />}
        {currentTab === 'files' && <FilesTab project={project} permissions={permissions} />}
        {currentTab === 'invoices' && permissions.canViewInvoices && (
          <InvoicesTab project={project} permissions={permissions} />
        )}
      </div>
    </div>
  )
}