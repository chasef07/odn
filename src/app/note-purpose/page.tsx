'use client'

import { useState } from 'react'
import { useLocalizedRouter as useRouter } from '@/components/i18n/useLocalizedRouter'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { FormLayout } from '@/components/form-layout'
import { FormRadioGroup } from '@/components/form/FormRadioGroup'
import { FormNavigation } from '@/components/form/FormNavigation'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { saveFormData, getFormData } from '@/lib/form-storage'
import { backRoute, nextRoute } from '@/lib/intake'
import {
  INSURANCE_CLAIM_NOTE_PURPOSE_ERROR,
  LEGAL_NOTE_PURPOSE_ERROR,
  notePurposeSchema,
} from '@/lib/validation-schemas'
import { isWorkPurpose, NOTE_PURPOSES } from '@/lib/form-constants'
import { useI18n } from '@/components/i18n/I18nProvider'
import type { z } from 'zod'

const NOTE_PURPOSE_OPTIONS = [
  {
    value: 'work' as const,
    label: NOTE_PURPOSES.work.label,
  },
  {
    value: 'school' as const,
    label: NOTE_PURPOSES.school.label,
  },
  {
    value: 'both' as const,
    label: NOTE_PURPOSES.both.label,
  },
  {
    value: 'travel' as const,
    label: NOTE_PURPOSES.travel.label,
  },
  {
    value: 'legal' as const,
    label: 'Legal Matters (Court, Jury Duty, Probation)',
  },
  {
    value: 'other' as const,
    label: NOTE_PURPOSES.other.label,
  },
]

const INSURANCE_CLAIM_OPTIONS = [
  { value: 'yes' as const, label: 'Yes' },
  { value: 'no' as const, label: 'No' },
]

const INSURANCE_CLAIM_QUESTION = 'Is this for an insurance claim?'

const AMAZON_FORM_LABEL =
  'I am an Amazon employee and would like to receive a completed Health Care Provider Form in addition to my note.'

const ROUTE = '/note-purpose'

type FormData = z.input<typeof notePurposeSchema>

export default function NotePurposePage() {
  const router = useRouter()
  const savedData = getFormData()
  const patientFirstName = savedData.patientFirstName || ''
  const [showLegalMatterDialog, setShowLegalMatterDialog] = useState(
    savedData.notePurpose === 'legal'
  )
  const [showInsuranceClaimDialog, setShowInsuranceClaimDialog] = useState(false)
  const { locale } = useI18n()

  const {
    register,
    handleSubmit,
    control,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(notePurposeSchema),
    defaultValues: {
      notePurpose: savedData.notePurpose || null,
      otherNotePurpose: savedData.otherNotePurpose || '',
      travelInsuranceClaim: savedData.travelInsuranceClaim || null,
      amazonFormRequested: savedData.amazonFormRequested === true,
    },
  })

  const selectedPurpose = useWatch({ control, name: 'notePurpose' })
  const selectedInsuranceClaim = useWatch({ control, name: 'travelInsuranceClaim' })
  const notePurposeRegister = register('notePurpose', {
    onChange: (event) => {
      if (event.target.value === 'legal') {
        setShowLegalMatterDialog(true)
      }
      if (!isWorkPurpose(event.target.value)) setValue('amazonFormRequested', false)
    },
  })

  const insuranceClaimRegister = register('travelInsuranceClaim', {
    onChange: (event) => {
      if (event.target.value === 'yes') {
        setShowInsuranceClaimDialog(true)
      }
    },
  })

  const dismissInsuranceClaimDialog = () => {
    setShowInsuranceClaimDialog(false)
    setValue('travelInsuranceClaim', null, { shouldDirty: true })
    clearErrors('travelInsuranceClaim')
  }

  const dismissLegalMatterDialog = () => {
    setShowLegalMatterDialog(false)
    setValue('notePurpose', null, { shouldDirty: true })
    clearErrors('notePurpose')
  }

  const handleLegalMatterDialogChange = (open: boolean) => {
    if (open) {
      setShowLegalMatterDialog(true)
      return
    }

    dismissLegalMatterDialog()
  }

  const onSubmit = (data: FormData) => {
    saveFormData({
      ...data,
      travelInsuranceClaim: data.notePurpose === 'travel' ? data.travelInsuranceClaim : null,
    })

    router.push(nextRoute(ROUTE, getFormData()))
  }

  const title = patientFirstName
    ? locale === 'es'
      ? `Cuéntenos para qué necesita ${patientFirstName} una nota médica.`
      : `Please tell us what ${patientFirstName} needs a doctor's note for?`
    : 'What do you need this note for?'

  return (
    <FormLayout route={ROUTE} title={title} description="" usePersonalization={true}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <FormRadioGroup
          fieldName="notePurpose"
          legend="What do you need this note for?"
          options={NOTE_PURPOSE_OPTIONS}
          register={notePurposeRegister}
          error={errors.notePurpose}
          selectedValue={selectedPurpose ?? undefined}
          variant="large-buttons"
        />

        {selectedPurpose === 'other' && (
          <div className="space-y-2">
            <Textarea
              id="otherNotePurpose"
              {...register('otherNotePurpose')}
              className="border-border/60 focus-visible:ring-primary/40 min-h-[80px] resize-none rounded-xl text-base focus-visible:ring-2"
              placeholder="Please describe the purpose..."
              aria-required="true"
              aria-invalid={!!errors.otherNotePurpose}
              aria-describedby={errors.otherNotePurpose ? 'otherNotePurpose-error' : undefined}
            />
            {errors.otherNotePurpose && (
              <p id="otherNotePurpose-error" className="text-sm text-red-500">
                {errors.otherNotePurpose.message}
              </p>
            )}
          </div>
        )}

        {selectedPurpose === 'travel' && (
          <div className="space-y-3">
            <p className="text-base font-medium" aria-hidden="true">
              {INSURANCE_CLAIM_QUESTION}
            </p>
            <FormRadioGroup
              fieldName="travelInsuranceClaim"
              legend={INSURANCE_CLAIM_QUESTION}
              options={INSURANCE_CLAIM_OPTIONS}
              register={insuranceClaimRegister}
              error={errors.travelInsuranceClaim}
              selectedValue={selectedInsuranceClaim ?? undefined}
              gridClassName="grid grid-cols-2 gap-2.5"
            />
          </div>
        )}

        {isWorkPurpose(selectedPurpose) && (
          <label className="text-muted-foreground flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              {...register('amazonFormRequested')}
              className="accent-primary mt-0.5 h-4 w-4 shrink-0"
            />
            <span>{AMAZON_FORM_LABEL}</span>
          </label>
        )}

        <FormNavigation backRoute={backRoute(ROUTE, savedData)} isSubmitting={isSubmitting} />
      </form>

      <Dialog open={showLegalMatterDialog} onOpenChange={handleLegalMatterDialogChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Legal matters are not eligible</DialogTitle>
            <DialogDescription className="text-base leading-6">
              {LEGAL_NOTE_PURPOSE_ERROR}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={dismissLegalMatterDialog}>
              Choose another reason
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showInsuranceClaimDialog}
        onOpenChange={(open) =>
          open ? setShowInsuranceClaimDialog(true) : dismissInsuranceClaimDialog()
        }
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Insurance claims are not eligible</DialogTitle>
            <DialogDescription className="text-base leading-6">
              {INSURANCE_CLAIM_NOTE_PURPOSE_ERROR}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={dismissInsuranceClaimDialog}>
              Go back
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FormLayout>
  )
}
