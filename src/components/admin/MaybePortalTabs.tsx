'use client'

import { useState } from 'react'
import { MaybeActionButtons } from './MaybeActionButtons'
import { ManualActionButtons } from './ManualActionButtons'
import { formatDateOnlyRange, formatInstantET, instantOf } from '@/lib/dates'
import { AmazonFormTag } from '@/components/admin/AmazonFormTag'
import { getMaybeReasonLabel } from '@/lib/maybe-reasons'
import type { MaybeSubmission, ManualSubmission } from '@/app/admin/_actions/queues'

interface MaybePortalTabsProps {
  maybeSubmissions: MaybeSubmission[]
  manualSubmissions: ManualSubmission[]
}

export function MaybePortalTabs({ maybeSubmissions, manualSubmissions }: MaybePortalTabsProps) {
  const [activeTab, setActiveTab] = useState<'maybe' | 'manual'>('maybe')

  const [approvalWarning, setApprovalWarning] = useState<string | null>(null)

  const submissions = activeTab === 'maybe' ? maybeSubmissions : manualSubmissions
  const tabTitle = activeTab === 'maybe' ? 'Maybe Queue' : 'Manual Notes'
  const emptyMessage =
    activeTab === 'maybe'
      ? 'All submissions marked as "Maybe" will appear here for further review.'
      : 'Submissions marked for manual handling will appear here. You can approve or deny them without automated emails or refunds.'

  return (
    <div className="space-y-6">
      {approvalWarning && (
        <div
          role="alert"
          className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-900"
        >
          <strong>Warning:</strong> {approvalWarning}
        </div>
      )}
      <div className="border-b border-gray-200">
        <nav className="-mb-px flex space-x-8" aria-label="Tabs">
          <button
            onClick={() => setActiveTab('maybe')}
            className={`border-b-2 px-1 py-4 text-sm font-medium whitespace-nowrap ${
              activeTab === 'maybe'
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700'
            } `}
          >
            Maybe Queue
            {maybeSubmissions.length > 0 && (
              <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs">
                {maybeSubmissions.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('manual')}
            className={`border-b-2 px-1 py-4 text-sm font-medium whitespace-nowrap ${
              activeTab === 'manual'
                ? 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700'
            } `}
          >
            Manual Notes
            {manualSubmissions.length > 0 && (
              <span className="ml-2 rounded-full bg-gray-200 px-2 py-0.5 text-xs">
                {manualSubmissions.length}
              </span>
            )}
          </button>
        </nav>
      </div>

      <div>
        <h2 className="text-foreground text-2xl font-bold">{tabTitle}</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {submissions.length} {submissions.length === 1 ? 'submission' : 'submissions'}
        </p>
      </div>

      {submissions.length === 0 && (
        <div className="rounded-lg border border-gray-200 bg-white p-12 text-center">
          <div className="mx-auto max-w-md">
            <div className="mb-4 text-6xl">{activeTab === 'maybe' ? '📋' : '📝'}</div>
            <h3 className="text-xl font-semibold text-gray-900">
              No {activeTab === 'maybe' ? 'Maybe' : 'Manual'} Submissions
            </h3>
            <p className="mt-2 text-sm text-gray-600">{emptyMessage}</p>
          </div>
        </div>
      )}

      {submissions.length > 0 && (
        <div className="-mx-4 sm:mx-0">
          <div className="overflow-x-auto rounded-none border-y border-gray-200 bg-white shadow sm:rounded-lg sm:border">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-6"
                  >
                    Patient Name
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-6"
                  >
                    Email
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-6"
                  >
                    Absence Dates
                  </th>
                  {activeTab === 'maybe' && (
                    <>
                      <th
                        scope="col"
                        className="px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-6"
                      >
                        Reason
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-6"
                      >
                        Email
                      </th>
                    </>
                  )}
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium tracking-wider text-gray-500 uppercase sm:px-6"
                  >
                    {activeTab === 'maybe' ? 'Marked as Maybe' : 'Marked as Manual'}
                  </th>
                  <th scope="col" className="relative px-4 py-3 sm:px-6">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 bg-white">
                {submissions.map((submission) => {
                  const maybeSubmission =
                    activeTab === 'maybe' ? (submission as MaybeSubmission) : null
                  const maybeEmailSentAt = maybeSubmission?.maybeEmailSentAt ?? null

                  return (
                    <tr key={submission.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-4 py-4 text-sm font-medium whitespace-nowrap text-gray-900 sm:px-6">
                        <div className="flex flex-col items-start gap-1">
                          <span>
                            {submission.patientFirstName} {submission.patientLastName}
                          </span>
                          <AmazonFormTag order={submission} />
                        </div>
                      </td>
                      <td className="px-4 py-4 text-sm whitespace-nowrap sm:px-6">
                        <a
                          href={`mailto:${submission.email}`}
                          className="text-blue-600 hover:underline"
                        >
                          {submission.email}
                        </a>
                      </td>
                      <td className="px-4 py-4 text-sm whitespace-nowrap text-gray-600 sm:px-6">
                        {formatDateOnlyRange(submission.firstDayOff, submission.lastDayOff)}
                      </td>
                      {maybeSubmission && (
                        <>
                          <td className="max-w-[220px] px-4 py-4 text-sm text-gray-600 sm:px-6">
                            {getMaybeReasonLabel(maybeSubmission.maybeReason)}
                            {maybeSubmission.maybeApprovedDays && (
                              <div className="mt-1 text-xs text-gray-500">
                                Can approve {maybeSubmission.maybeApprovedDays}{' '}
                                {maybeSubmission.maybeApprovedDays === 1 ? 'day' : 'days'}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-4 text-sm whitespace-nowrap text-gray-500 sm:px-6">
                            {maybeEmailSentAt
                              ? formatInstantET(instantOf(maybeEmailSentAt))
                              : 'Not sent'}
                          </td>
                        </>
                      )}
                      <td className="px-4 py-4 text-sm whitespace-nowrap text-gray-500 sm:px-6">
                        {submission.reviewedAt
                          ? formatInstantET(instantOf(submission.reviewedAt))
                          : 'N/A'}
                      </td>
                      <td className="px-4 py-4 text-right text-sm font-medium whitespace-nowrap sm:px-6">
                        {maybeSubmission ? (
                          <MaybeActionButtons
                            submission={maybeSubmission}
                            onWarning={setApprovalWarning}
                          />
                        ) : (
                          <ManualActionButtons submissionId={submission.id} />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
