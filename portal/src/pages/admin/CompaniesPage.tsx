import { isolate, type Company } from '@meetingpnt/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { companiesApi } from '../../api/companiesApi.js';
import { CompanyPeople } from '../../components/CompanyPeople.js';
import { Button } from '../../components/ui/Button.js';
import { Card } from '../../components/ui/Card.js';
import { PageContainer } from '../../components/ui/PageContainer.js';
import { TextField } from '../../components/ui/TextField.js';
import { apiErrorMessage, useTranslation } from '../../i18n/index.js';

export function CompaniesPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const query = useQuery({ queryKey: ['admin', 'companies'], queryFn: companiesApi.list });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'companies'] });

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await companiesApi.create(name);
      setName('');
      await refresh();
    } catch (err) {
      setError(apiErrorMessage(err, t('common.somethingWentWrong')));
    }
  }

  return (
    <PageContainer className="max-w-4xl">
      <h1 className="text-2xl font-semibold text-ink">{t('companies.nav')}</h1>
      <p className="mt-1 text-sm text-ink-secondary">{t('companies.subtitle')}</p>

      <form onSubmit={handleCreate} className="mt-6 flex flex-wrap items-end gap-3">
        <TextField
          label={t('companies.newName')}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit">{t('companies.create')}</Button>
      </form>
      {error && <p className="mt-2 text-sm text-tone-danger-fg">{error}</p>}

      {query.isLoading && <p className="mt-4 text-sm text-ink-secondary">{t('common.loading')}</p>}
      {query.error && (
        <p className="mt-4 text-sm text-tone-danger-fg">
          {apiErrorMessage(query.error, t('common.somethingWentWrong'))}
        </p>
      )}
      {query.data?.companies.length === 0 && (
        <p className="mt-6 text-sm text-ink-muted">{t('companies.none')}</p>
      )}
      {query.data?.companies.map((company) => (
        <CompanyCard key={company.id} company={company} onChanged={refresh} />
      ))}
    </PageContainer>
  );
}

function CompanyCard({ company, onChanged }: { company: Company; onChanged: () => void }) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(company.name);

  async function handleRename(e: React.FormEvent) {
    e.preventDefault();
    await companiesApi.rename(company.id, name);
    setRenaming(false);
    onChanged();
  }

  async function handleDelete() {
    const message = t('companies.confirmDelete', { company: isolate(company.name) });
    if (!window.confirm(message)) return;
    await companiesApi.remove(company.id);
    onChanged();
  }

  return (
    <Card className="mt-4">
      {renaming ? (
        <form onSubmit={handleRename} className="flex flex-wrap items-end gap-3">
          <TextField
            label={t('companies.newName')}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit">{t('common.save')}</Button>
          <Button type="button" variant="secondary" onClick={() => setRenaming(false)}>
            {t('common.cancel')}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-lg font-semibold text-ink">
            <bdi>{company.name}</bdi>
          </h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setName(company.name);
              setRenaming(true);
            }}
          >
            {t('companies.rename')}
          </Button>
          <Button variant="ghost" size="sm" onClick={handleDelete}>
            {t('companies.delete')}
          </Button>
        </div>
      )}

      <h3 className="mt-4 text-sm font-medium text-ink-secondary">{t('companies.staff')}</h3>
      <CompanyPeople
        people={company.staff}
        api={companiesApi.staff(company.id)}
        emptyText={t('companies.noStaff')}
        addLabel={t('companies.addStaff')}
        confirmRemove={(person) =>
          t('companies.confirmRemoveStaff', { name: person, company: isolate(company.name) })
        }
        onChanged={onChanged}
      />
    </Card>
  );
}
