'use client';

import { useState, useEffect } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FilterChips } from '@/components/shared/FilterChips';
import { EXPENSE_CATEGORIES, type Expense, type Recurrence } from '@/lib/hooks/use-expenses';
import { toast } from 'sonner';

interface ExpenseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense: Expense | null;
  onSave: (data: Partial<Expense>) => Promise<void>;
}

export function ExpenseDialog({ open, onOpenChange, expense, onSave }: ExpenseDialogProps) {
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    amount: '',
    category: 'Other',
    description: '',
    date: new Date().toISOString().split('T')[0],
    recurrence: 'one-time' as Recurrence,
    endDate: '',
  });
  const recurring = formData.recurrence !== 'one-time';

  useEffect(() => {
    if (open) {
      if (expense) {
        setFormData({
          amount: expense.amount.toString(),
          category: expense.category,
          description: expense.description || '',
          date: expense.date ? new Date(expense.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          recurrence: expense.recurrence ?? 'one-time',
          endDate: expense.endDate ? new Date(expense.endDate).toISOString().split('T')[0] : '',
        });
      } else {
        setFormData({
          amount: '',
          category: 'Other',
          description: '',
          date: new Date().toISOString().split('T')[0],
          recurrence: 'one-time',
          endDate: '',
        });
      }
    }
  }, [open, expense]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await onSave({
        amount: Number(formData.amount),
        category: formData.category,
        description: formData.description,
        date: new Date(formData.date).toISOString(),
        recurrence: formData.recurrence,
        endDate: recurring && formData.endDate ? new Date(formData.endDate).toISOString() : null,
      });
      onOpenChange(false);
    } catch (error) {
      toast.error('The expense was not saved', { description: error instanceof Error ? error.message : undefined });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{expense ? 'Edit expense' : 'Add expense'}</DialogTitle>
            <DialogDescription>It counts towards money spent in Finance.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="amount">Amount</Label>
              <Input
                id="amount"
                type="number"
                step="0.01"
                required
                value={formData.amount}
                onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="category">Category</Label>
              <Select value={formData.category} onValueChange={(val) => setFormData({ ...formData, category: val })}>
                <SelectTrigger id="category">
                  <SelectValue placeholder="Select a category" />
                </SelectTrigger>
                <SelectContent>
                  {EXPENSE_CATEGORIES.map(cat => (
                    <SelectItem key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-medium">How often</span>
              <FilterChips
                label="How often"
                options={[
                  { value: 'one-time', label: 'One-time' },
                  { value: 'recurring', label: 'Recurring' },
                ]}
                value={recurring ? 'recurring' : 'one-time'}
                onChange={(v) => setFormData({ ...formData, recurrence: v === 'recurring' ? 'monthly' : 'one-time' })}
              />
              {recurring && (
                <Select value={formData.recurrence} onValueChange={(v) => setFormData({ ...formData, recurrence: v as Recurrence })}>
                  <SelectTrigger aria-label="Repeats"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                    <SelectItem value="yearly">Yearly</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="date">{recurring ? 'First due on' : 'Date'}</Label>
              <Input
                id="date"
                type="date"
                required
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
              />
            </div>
            {recurring && (
              <div className="grid gap-2">
                <Label htmlFor="endDate">Ends on (optional)</Label>
                <Input
                  id="endDate"
                  type="date"
                  min={formData.date}
                  value={formData.endDate}
                  onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                />
                {expense && (
                  <p className="text-[13px] text-muted-foreground">
                    A new amount changes past months too. To keep them, end this one and add another.
                  </p>
                )}
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="description">Description (optional)</Label>
              <Input
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? 'Saving' : expense ? 'Save changes' : 'Add expense'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
