'use client';

import { authFetch } from '@/lib/auth-fetch';

import { useState, useEffect, useCallback } from 'react';
import { FilterChips } from '@/components/shared/FilterChips';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth-context';
import { Loader2, Edit, UserPlus, Info, Eye, EyeOff, Trash2 } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { DataTable, type Column } from '@/components/shared/DataTable';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';

const USER_ROLES = ['manager', 'sales', 'editor', 'shoot', 'admin', 'marketing'];

const REDIRECT_PATHS = [
  { label: 'Manager View (/manager)', value: '/manager' },
  { label: 'Sales Board (/sales)', value: '/sales' },
  { label: 'Editor View (/editor)', value: '/editor' },
  { label: 'Shoot Calendar (/shoot)', value: '/shoot' },
  { label: 'Marketing Dashboard (/marketing)', value: '/marketing' },
];

import dynamic from 'next/dynamic';
const OrgChart = dynamic(() => import('@/components/settings/OrgChart').then((mod) => mod.OrgChart), { ssr: false });

export default function SettingsPage() {
  const { user } = useAuth();

  // Team List States
  const [employees, setEmployees] = useState<any[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState(false);
  const [userViewMode, setUserViewMode] = useState<'table' | 'tree'>('table');

  // Employee Form Sheet States
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<any | null>(null); // Null means adding
  const [empName, setEmpName] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empDesignation, setEmpDesignation] = useState('');
  const [empRole, setEmpRole] = useState('sales');
  const [empUsername, setEmpUsername] = useState('');
  const [empRedirect, setEmpRedirect] = useState('/sales');
  const [empPassword, setEmpPassword] = useState('');
  const [empIsActive, setEmpIsActive] = useState(true);
  const [empSubmitting, setEmpSubmitting] = useState(false);

  // Delete Employee Confirmation Dialog States
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [employeeToDelete, setEmployeeToDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeletingEmp, setIsDeletingEmp] = useState(false);

  const isManager = user?.role === 'manager' || user?.role === 'super_admin';

  // Load Employee List for Managers
  const fetchEmployees = useCallback(async () => {
    if (!isManager) return;
    setEmployeesLoading(true);
    try {
      const res = await authFetch('/api/users', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setEmployees(data.users ?? []);
      }
    } catch (err) {
      console.error('Failed to load employee list:', err);
    } finally {
      setEmployeesLoading(false);
    }
  }, [isManager]);

  useEffect(() => {
    fetchEmployees();
  }, [fetchEmployees]);

  if (!user) {
    return null;
  }

  // Open Sheet to Add New Employee
  const handleAddEmployee = () => {
    setEditingEmployee(null);
    setEmpName('');
    setEmpEmail('');
    setEmpPhone('');
    setEmpDesignation('');
    setEmpRole('sales');
    setEmpUsername('');
    setEmpRedirect('/sales');
    setEmpIsActive(true);
    setEmpPassword('');
    setSheetOpen(true);
  };

  // Open Sheet to Edit Existing Employee
  const handleEditEmployee = (emp: any) => {
    setEditingEmployee(emp);
    setEmpName(emp.name || '');
    setEmpEmail(emp.email || '');
    setEmpPhone(emp.phone || '');
    setEmpDesignation(emp.designation || '');
    setEmpRole(emp.role || 'sales');
    setEmpUsername(emp.username || '');
    setEmpRedirect(emp.redirectTo || '/sales');
    setEmpIsActive(emp.isActive !== false);
    setEmpPassword(''); // Clear password (optional on edit)
    setSheetOpen(true);
  };

  // Handle Employee Form Submissions
  const handleEmployeeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmpSubmitting(true);
    try {
      const url = '/api/users';
      const method = editingEmployee ? 'PUT' : 'POST';
      const payload: any = {
        name: empName,
        email: empEmail,
        phone: empPhone,
        designation: empDesignation,
        role: empRole,
        username: empUsername,
        redirectTo: empRedirect,
        isActive: empIsActive,
        password: empPassword || undefined,
      };

      if (editingEmployee) {
        payload.id = editingEmployee.id;
      } else if (!empPassword) {
        throw new Error('Password is required for new employees');
      }

      const response = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? 'Failed to save employee profile');
      }

      toast.success(editingEmployee ? 'Employee Updated' : 'Employee Created', {
        description: editingEmployee ? 'Employee details saved successfully' : 'New employee profile added successfully',
      });

      setSheetOpen(false);
      await fetchEmployees();
      
      // If manager updated their own credentials from the manager list, reload
      if (editingEmployee && editingEmployee.id === user.id) {
        window.location.reload();
      }
    } catch (err) {
      toast.error('Operation failed', {
        description: err instanceof Error ? err.message : 'Unknown error occurred',
      });
    } finally {
      setEmpSubmitting(false);
    }
  };

  // Open Delete Confirmation Modal
  const confirmDeleteEmployee = (empId: string, empName: string) => {
    setEmployeeToDelete({ id: empId, name: empName });
    setDeleteDialogOpen(true);
  };

  // Handle Employee Deletion
  const handleDeleteEmployee = async () => {
    if (!employeeToDelete) return;
    
    setIsDeletingEmp(true);
    try {
      const response = await authFetch(`/api/users/${employeeToDelete.id}`, {
        method: 'DELETE',
      });
      
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error ?? 'Failed to delete employee');
      }
      
      toast.success('Employee Deleted', {
        description: `${employeeToDelete.name} has been successfully removed.`,
      });
      
      setDeleteDialogOpen(false);
      setEmployeeToDelete(null);
      await fetchEmployees();
    } catch (err) {
      toast.error('Delete failed', {
        description: err instanceof Error ? err.message : 'Unknown error occurred',
      });
    } finally {
      setIsDeletingEmp(false);
    }
  };

  // User Management Table Columns
  const employeeColumns: Column<any>[] = [
    {
      key: 'name',
      header: 'Name',
      sortable: true,
      sortValue: (emp) => emp.name,
      cell: (emp) => (
        <div className="flex items-center gap-2">
          <Avatar className="h-8 w-8">
            <AvatarFallback className="bg-secondary text-xs">
              {emp.initials || (emp.name ? emp.name[0] : 'E')}
            </AvatarFallback>
          </Avatar>
          <div>
            <p className="font-semibold text-sm">{emp.name}</p>
            <p className="text-xs text-muted-foreground">{emp.designation || 'Staff'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'username',
      header: 'Username',
      cell: (emp) => <span className="">{emp.username}</span>,
    },
    {
      key: 'email',
      header: 'Contact',
      cell: (emp) => (
        <div>
          <p>{emp.email}</p>
          {emp.phone && <p className="text-[13px] text-muted-foreground">{emp.phone}</p>}
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      cell: (emp) => (
        <span className="capitalize">
          {emp.role?.replace('_', ' ')}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (emp) => (
        <span className={`inline-block text-xs border px-2 py-0.5 rounded-full font-medium ${emp.isActive !== false ? 'bg-success/10 text-success border-success/20' : 'bg-danger/10 text-danger border-danger/20'}`}>
          {emp.isActive !== false ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      cell: (emp) => (
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={() => handleEditEmployee(emp)} aria-label="Edit">
            <Edit className="h-4 w-4 text-muted-foreground hover:text-foreground" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => confirmDeleteEmployee(emp.id || emp._id, emp.name)} aria-label="Delete">
            <Trash2 className="h-4 w-4 text-danger hover:text-danger" />
          </Button>
        </div>
      ),
    },
  ];

  const ProfileDetailsCard = () => (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center gap-4">
          <Avatar className="h-12 w-12">
            <AvatarFallback className="bg-secondary font-medium">{user?.initials || 'U'}</AvatarFallback>
          </Avatar>
          <div>
            <p className="text-lg font-semibold">{user?.name || 'User'}</p>
            <p className="text-muted-foreground">{user?.designation || 'Hogwarts Media'}</p>
          </div>
        </div>
        <dl className="mt-6 divide-y border-t">
          {[
            ['Email', user?.email],
            ['Username', user?.username],
            ['Phone', user?.phone],
            ['Role', user?.role?.replace('_', ' ')],
          ].map(([label, value]) => (
            <div key={label} className="grid grid-cols-[8rem_1fr] gap-4 py-3 last:pb-0">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={label === 'Role' ? 'capitalize' : 'break-words'}>{value || 'Not set'}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Your account and the team"
        actions={
          isManager && (
            <Button size="sm" onClick={handleAddEmployee}>
              <UserPlus className="mr-1.5 h-4 w-4" />
              Add person
            </Button>
          )
        }
      />

      <div className="max-w-4xl">
        {!isManager ? (
          // Non-manager View: READ-ONLY Form with Manager Notification
          <div className="space-y-6">
            <p className="text-muted-foreground">To change any of this, ask your manager.</p>

            <ProfileDetailsCard />
          </div>
        ) : (
          // Manager View: TABS Layout with clean Profile card + User Management list
          <Tabs defaultValue="profile" className="w-full">
            <TabsList className="mb-4">
              <TabsTrigger value="profile">Your profile</TabsTrigger>
              <TabsTrigger value="users">Team</TabsTrigger>
            </TabsList>

            <TabsContent value="profile">
              <ProfileDetailsCard />
            </TabsContent>

            <TabsContent value="users">
              {employeesLoading ? (
                <div className="flex justify-center py-12">
                  <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <div className="space-y-4">
                  <FilterChips
                    label="View"
                    value={userViewMode}
                    onChange={setUserViewMode}
                    options={[
                      { value: 'table', label: 'List' },
                      { value: 'tree', label: 'Org chart' },
                    ]}
                  />
                  
                  {userViewMode === 'table' ? (
                    <DataTable
                      data={employees}
                      columns={employeeColumns}
                      searchKeys={['name', 'email', 'username', 'role']}
                      searchPlaceholder="Search name, email or role"
                    />
                  ) : (
                    <OrgChart employees={employees} />
                  )}
                </div>
              )}
            </TabsContent>
          </Tabs>
        )}
      </div>

      {/* Employee Add/Edit side sheet drawer */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{editingEmployee ? 'Edit person' : 'Add person'}</SheetTitle>
            <SheetDescription>
              {editingEmployee ? 'Change their details, role or access.' : 'They can sign in as soon as you save.'}
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleEmployeeSubmit} className="space-y-4 mt-6">
            <div className="space-y-2">
              <Label htmlFor="empName">Full name</Label>
              <Input
                id="empName"
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empEmail">Email</Label>
              <Input
                id="empEmail"
                type="email"
                required
                value={empEmail}
                onChange={(e) => setEmpEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empPhone">Phone</Label>
              <Input
                id="empPhone"
                placeholder="+91 ..."
                value={empPhone}
                onChange={(e) => setEmpPhone(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empDesignation">Designation</Label>
              <Input
                id="empDesignation"
                placeholder="e.g. Creative Editor"
                value={empDesignation}
                onChange={(e) => setEmpDesignation(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empRole">Role</Label>
              <Select value={empRole} onValueChange={setEmpRole}>
                <SelectTrigger id="empRole">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {USER_ROLES.map((role) => (
                    <SelectItem key={role} value={role}>
                      {role === 'manager' ? 'manager' : role}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="empUsername">Username</Label>
              <Input
                id="empUsername"
                value={empUsername}
                onChange={(e) => setEmpUsername(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="empRedirect">Opens on</Label>
              <Select value={empRedirect} onValueChange={setEmpRedirect}>
                <SelectTrigger id="empRedirect">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REDIRECT_PATHS.map((path) => (
                    <SelectItem key={path.value} value={path.value}>
                      {path.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="empIsActive">Account</Label>
              <Select value={empIsActive ? 'true' : 'false'} onValueChange={(v) => setEmpIsActive(v === 'true')}>
                <SelectTrigger id="empIsActive">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">Active</SelectItem>
                  <SelectItem value="false">Inactive, cannot be assigned work</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="empPassword">Password</Label>
              <Input
                id="empPassword"
                type="password"
                placeholder={editingEmployee ? 'Leave empty to keep unchanged' : 'Required for login'}
                value={empPassword}
                onChange={(e) => setEmpPassword(e.target.value)}
                required={!editingEmployee}
              />
            </div>

            <Button type="submit" disabled={empSubmitting} className="w-full mt-4">
              {empSubmitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Saving
                </>
              ) : (
                editingEmployee ? 'Save changes' : 'Add person'
              )}
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      {/* Delete Employee Confirmation Modal */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent className="bg-background border-border">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {employeeToDelete?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They lose access to the CRM straight away. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingEmp}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleDeleteEmployee();
              }}
              disabled={isDeletingEmp}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeletingEmp ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Deleting
                </>
              ) : (
                'Delete person'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
