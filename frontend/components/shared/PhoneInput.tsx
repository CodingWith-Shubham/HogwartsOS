'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { COUNTRIES, type Country } from '@/lib/countries';
import { cn } from '@/lib/utils';

const INDIA = COUNTRIES[0];
/** Names people type that are not the official ones. */
const ALSO: Record<string, string> = { AE: 'uae dubai', GB: 'uk england scotland wales', US: 'usa america' };
/** Here the leading zero is part of the number, not a prefix for local calls. */
const KEEPS_ZERO = ['IT', 'VA', 'SM', 'CI', 'GA', 'CG'];

const digitsOf = (value: string) => value.replace(/\D/g, '');

/** '+971 50 123 4567' → United Arab Emirates. The longest matching code wins. */
const countryOf = (digits: string) =>
  COUNTRIES.filter((c) => c.main && digits.startsWith(c.code)).sort((a, b) => b.code.length - a.code.length)[0];

const search = (term: string) => {
  const text = term.trim().toLowerCase();
  if (!text) return COUNTRIES;
  const code = digitsOf(text);
  if (code) {
    return COUNTRIES.filter((c) => c.code.startsWith(code)).sort(
      (a, b) => Number(b.code === code) - Number(a.code === code) || Number(Boolean(b.main)) - Number(Boolean(a.main))
    );
  }
  const rank = (c: Country) => {
    const name = c.name.toLowerCase();
    if (c.iso.toLowerCase() === text || name.startsWith(text)) return 0;
    if (` ${name} ${ALSO[c.iso] ?? ''}`.includes(` ${text}`)) return 1;
    return name.includes(text) ? 2 : 3;
  };
  return COUNTRIES.filter((c) => rank(c) < 3).sort((a, b) => rank(a) - rank(b));
};

/** Why a number from this field cannot be right, or '' when it can. */
export function phoneProblem(value: string): string {
  const digits = digitsOf(value);
  if (!digits) return '';
  if (digits.startsWith('91')) return digits.length === 12 ? '' : 'Indian numbers have 10 digits after +91.';
  return digits.length >= 8 && digits.length <= 15 ? '' : 'Check the number of digits.';
}

const Flag = ({ iso }: { iso: string }) => (
  // Windows does not draw flag emoji, so these are pictures.
  // eslint-disable-next-line @next/next/no-img-element
  <img src={`/flags/${iso}.svg`} alt="" loading="lazy" className="h-3.5 w-[21px] shrink-0 rounded-[2px] object-cover" />
);

/** Country code and number. The form gets them as one value, such as +919876543210. */
export function PhoneInput({ id, name }: { id: string; name: string }) {
  const [country, setCountry] = useState<Country>(INDIA);
  const [number, setNumber] = useState('');
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const results = useMemo(() => search(term), [term]);

  const national = KEEPS_ZERO.includes(country.iso) ? digitsOf(number) : digitsOf(number).replace(/^0+/, '');

  const handleNumber = (value: string) => {
    // A pasted number may bring its own country code.
    if (/^\s*(\+|00)/.test(value)) {
      const digits = digitsOf(value).replace(/^00/, '');
      const found = digits.startsWith(country.code) ? country : countryOf(digits);
      if (found && digits.length > found.code.length + 3) {
        setCountry(found);
        setNumber(digits.slice(found.code.length));
        return;
      }
    } else if (country.iso === 'IN' && /^91\d{10}$/.test(digitsOf(value))) {
      setNumber(digitsOf(value).slice(2));
      return;
    }
    setNumber(value.replace(/[^\d\s()+-]/g, ''));
  };

  return (
    <div className="flex gap-2">
      <input type="hidden" name={name} value={national ? `+${country.code}${national}` : ''} />
      {/* modal, so the list can scroll inside a side panel */}
      <Popover
        modal
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setTerm('');
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Country code: ${country.name} +${country.code}`}
            className="flex h-9 shrink-0 items-center gap-2 rounded-md border border-input bg-background px-3 text-sm tabular-nums ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          >
            <Flag iso={country.iso} />+{country.code}
            <ChevronDown className="h-4 w-4 opacity-50" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
          <Command shouldFilter={false}>
            <CommandInput value={term} onValueChange={setTerm} placeholder="Search country or code" />
            <CommandList>
              {results.length === 0 && <CommandEmpty>No country found.</CommandEmpty>}
              {results.map((c) => (
                <CommandItem
                  key={c.iso}
                  value={c.iso}
                  onSelect={() => {
                    setCountry(c);
                    setOpen(false);
                    setTerm('');
                  }}
                  className="gap-2.5 px-3 py-2"
                >
                  <Flag iso={c.iso} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="tabular-nums text-muted-foreground">+{c.code}</span>
                  <Check className={cn('h-4 w-4 shrink-0', c.iso === country.iso ? 'opacity-100' : 'opacity-0')} />
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <Input
        id={id}
        type="tel"
        autoComplete="off"
        value={number}
        onChange={(e) => handleNumber(e.target.value)}
        placeholder={country.iso === 'IN' ? '98765 43210' : 'Phone number'}
        className="min-w-0 flex-1"
      />
    </div>
  );
}
