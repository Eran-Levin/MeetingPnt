import { isolate } from '@meetingpnt/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { companiesApi } from '../../api/companiesApi.js';
import { CompanyPeople } from '../../components/CompanyPeople.js';
import { Card } from '../../components/ui/Card.js';
import { PageContainer } from '../../components/ui/PageContainer.js';
import { apiErrorMessage, useTranslation } from '../../i18n/index.js';

/** A tour company's list of leaders, kept by its office staff. */
export function LeadersPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['operator', 'company'], queryFn: companiesApi.mine, retry: false });

  return (
    <PageContainer className="max-w-4xl">
      <h1 className="text-2xl font-semibold text-ink">{t('leaderList.nav')}</h1>

      {query.isLoading && <p className="mt-4 text-sm text-ink-secondary">{t('common.loading')}</p>}
      {query.error && (
        <p className="mt-4 text-sm text-tone-danger-fg">
          {apiErrorMessage(query.error, t('common.somethingWentWrong'))}
        </p>
      )}

      {query.data && (
        <>
          <p className="mt-1 text-sm text-ink-secondary">
            {t('leaderList.subtitle', { company: isolate(query.data.company.name) })}
          </p>
          <Card className="mt-6">
            <CompanyPeople
              people={query.data.leaders}
              api={companiesApi.leaders}
              emptyText={t('leaderList.none')}
              addLabel={t('leaderList.add')}
              confirmRemove={(name) => t('leaderList.confirmRemove', { name })}
              onChanged={() => queryClient.invalidateQueries({ queryKey: ['operator', 'company'] })}
            />
          </Card>
        </>
      )}
    </PageContainer>
  );
}
