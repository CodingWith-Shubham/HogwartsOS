import Image from 'next/image';

/** Signed-out pages: the studio's own artwork beside a plain form. */
export function AuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <main className="grid min-h-screen grid-rows-[auto_1fr] bg-card md:grid-cols-2 md:grid-rows-1">
      <div className="flex items-center justify-center overflow-hidden bg-black">
        <Image
          src="/icon-512x512.png"
          alt="Hogwarts Media. A realm where art creates magic."
          width={512}
          height={512}
          priority
          className="-my-10 w-72 md:my-0 md:w-full md:max-w-[560px]"
        />
      </div>
      <div className="flex justify-center px-6 py-10 md:items-center">
        <div className="w-full max-w-sm">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{title}</h1>
          {description && <p className="mt-1 text-muted-foreground">{description}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </main>
  );
}
