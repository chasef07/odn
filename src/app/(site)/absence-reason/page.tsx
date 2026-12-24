'use client'

import { useLocalizedRouter as useRouter } from '@/components/i18n/useLocalizedRouter'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { FormLayout } from '@/components/form-layout'
import { FormRadioGroup } from '@/components/form/FormRadioGroup'
import { FormNavigation } from '@/components/form/FormNavigation'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { saveFormData, getFormData } from '@/lib/form-storage'
import { backRoute, nextRoute } from '@/lib/intake'
import { absenceReasonSchema } from '@/lib/validation-schemas'
import { ABSENCE_REASONS } from '@/lib/form-constants'
import { useI18n } from '@/components/i18n/I18nProvider'
import type { z } from 'zod'

const ROUTE = '/absence-reason'

type FormData = z.input<typeof absenceReasonSchema>

export default function AbsenceReasonPage() {
  const router = useRouter()
  const savedData = getFormData()
  const patientFirstName = savedData.patientFirstName || ''
  const { locale } = useI18n()

  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    resolver: zodResolver(absenceReasonSchema),
    defaultValues: savedData,
  })

  const selectedReason = useWatch({ control, name: 'absenceReason' })

  const absenceReasonOptions = [...ABSENCE_REASONS]

  const onSubmit = (data: FormData) => {
    const previousReason = savedData.absenceReason
    if (previousReason !== data.absenceReason) {
      saveFormData({ ...data, symptoms: [], otherSymptomText: '' })
    } else {
      saveFormData(data)
    }

    router.push(nextRoute(ROUTE, getFormData()))
  }

  const title = patientFirstName
    ? locale === 'es'
      ? `¿Cuál es el motivo de la ausencia de ${patientFirstName}?`
      : `What's the reason for ${patientFirstName}'s absence?`
    : 'What is your reason for absence?'

  return (
    <FormLayout route={ROUTE} title={title} description="" usePersonalization={true}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <FormRadioGroup
          fieldName="absenceReason"
          legend="What is your reason for absence?"
          options={absenceReasonOptions.map((r) => ({ value: r, label: r }))}
          register={register('absenceReason')}
          error={errors.absenceReason}
          selectedValue={selectedReason ?? undefined}
          gridClassName="grid gap-2.5 sm:grid-cols-2"
        />

        {selectedReason === 'Other' && (
          <div className="space-y-2">
            <Input
              id="otherAbsenceReason"
              type="text"
              {...register('otherAbsenceReason')}
              className="border-border/60 focus-visible:ring-primary/40 h-12 rounded-xl text-base focus-visible:ring-2"
              placeholder="Please specify the reason..."
              aria-required="true"
              aria-invalid={!!errors.otherAbsenceReason}
              aria-describedby={errors.otherAbsenceReason ? 'otherAbsenceReason-error' : undefined}
            />
            {errors.otherAbsenceReason && (
              <p id="otherAbsenceReason-error" className="text-sm text-red-500">
                {errors.otherAbsenceReason.message}
              </p>
            )}
          </div>
        )}

        {selectedReason === "Doctor's appointment" && (
          <div className="space-y-2">
            <Label htmlFor="appointmentType" className="text-base">
              What kind of doctor&apos;s appointment did you have?
            </Label>
            <Input
              id="appointmentType"
              type="text"
              maxLength={200}
              {...register('appointmentType')}
              className="border-border/60 focus-visible:ring-primary/40 h-12 rounded-xl text-base focus-visible:ring-2"
              placeholder="For example: eye exam, physical therapy"
              aria-required="true"
              aria-invalid={!!errors.appointmentType}
              aria-describedby={errors.appointmentType ? 'appointmentType-error' : undefined}
            />
            {errors.appointmentType && (
              <p id="appointmentType-error" className="text-sm text-red-500">
                {errors.appointmentType.message}
              </p>
            )}
          </div>
        )}

        {selectedReason === 'Accident or injury' && (
          <div className="space-y-2">
            <Label htmlFor="injuryBodyPart" className="text-base">
              What part of your body is affected?
            </Label>
            <Input
              id="injuryBodyPart"
              type="text"
              maxLength={200}
              {...register('injuryBodyPart')}
              className="border-border/60 focus-visible:ring-primary/40 h-12 rounded-xl text-base focus-visible:ring-2"
              placeholder="For example: left ankle, right wrist, lower back"
              aria-required="true"
              aria-invalid={!!errors.injuryBodyPart}
              aria-describedby={errors.injuryBodyPart ? 'injuryBodyPart-error' : undefined}
            />
            {errors.injuryBodyPart && (
              <p id="injuryBodyPart-error" className="text-sm text-red-500">
                {errors.injuryBodyPart.message}
              </p>
            )}
          </div>
        )}

        {selectedReason === 'Taking care of someone' && (
          <div className="space-y-2">
            <Label htmlFor="caregiverMedicalIssue" className="text-base">
              What is the medical issue they are experiencing?
            </Label>
            <Input
              id="caregiverMedicalIssue"
              type="text"
              maxLength={200}
              {...register('caregiverMedicalIssue')}
              className="border-border/60 focus-visible:ring-primary/40 h-12 rounded-xl text-base focus-visible:ring-2"
              placeholder="For example: flu, surgery recovery"
              aria-required="true"
              aria-invalid={!!errors.caregiverMedicalIssue}
              aria-describedby={
                errors.caregiverMedicalIssue ? 'caregiverMedicalIssue-error' : undefined
              }
            />
            {errors.caregiverMedicalIssue && (
              <p id="caregiverMedicalIssue-error" className="text-sm text-red-500">
                {errors.caregiverMedicalIssue.message}
              </p>
            )}
          </div>
        )}

        <FormNavigation backRoute={backRoute(ROUTE, savedData)} isSubmitting={isSubmitting} />
      </form>
    </FormLayout>
  )
}
