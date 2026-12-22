'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useAuth } from '@/lib/auth-context';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function CorrectionsVsRevisionsWidget() {
  const { user } = useAuth();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!['manager', 'admin', 'super_admin'].includes(user?.role ?? '')) return;

    const fetchData = async () => {
      try {
        const res = await fetch('/api/dashboard/corrections-vs-revisions');
        const json = await res.json();
        if (res.ok && json.data) {
          setData(json.data);
        }
      } catch (error) {
        console.error('Failed to fetch corrections vs revisions data', error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [user]);

  if (!['manager', 'admin', 'super_admin'].includes(user?.role ?? '')) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rework by project</CardTitle>
        <CardDescription>Corrections come from the manager, revisions from the client.</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        {loading ? (
          <div className="h-40 animate-pulse rounded-md bg-muted" />
        ) : data.length === 0 ? (
          <p className="text-muted-foreground">No corrections or revisions yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-0">Project</TableHead>
                <TableHead>Editor</TableHead>
                <TableHead className="text-right">Corrections</TableHead>
                <TableHead className="text-right">Revisions</TableHead>
                <TableHead className="pr-0 text-right">Still open</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...data]
                .sort((x, y) => y.correctionCount + y.revisionCount - (x.correctionCount + x.revisionCount))
                .map((row) => (
                  <TableRow key={row.projectId} className="hover:bg-transparent">
                    <TableCell className="pl-0">
                      <span className="block font-medium">{row.clientName}</span>
                      <span className="block text-[13px] text-muted-foreground">{row.projectName}</span>
                    </TableCell>
                    <TableCell>{row.editorName || 'Not assigned'}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.correctionCount}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.revisionCount}</TableCell>
                    <TableCell className="pr-0 text-right tabular-nums">{row.openCorrections}</TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
