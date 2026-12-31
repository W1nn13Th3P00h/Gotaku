import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

import { supabasePublicKey, supabaseUrl } from '@/lib/supabase/env'

/**
 * Chemins accessibles sans session. Tout le reste est protégé.
 *
 * `/auth` y figure pour que la déconnexion aboutisse même si la session a déjà
 * expiré : sinon la requête est redirigée vers /login avant d'atteindre la route,
 * et les cookies restent en place.
 */
const PUBLIC_PATHS = ['/login', '/auth']

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/**
 * Rafraîchit la session à chaque requête et redirige vers /login si elle est absente.
 *
 * Le `response` doit être celui construit ici : c'est lui qui porte les cookies
 * réécrits par le SDK. En renvoyer un autre déconnecte l'utilisateur au bout d'une
 * heure, quand le token expire sans jamais être rafraîchi.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request })

  const supabase = createServerClient(supabaseUrl(), supabasePublicKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value)
        }
        response = NextResponse.next({ request })
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options)
        }
      },
    },
  })

  // getClaims et pas getSession : la signature du token est vérifiée, là où getSession
  // fait confiance au cookie. Et pas getUser, qui ajoute un appel réseau à chaque
  // navigation : le projet signe en ES256, la vérification se fait ici avec la clé
  // publique. Un token expiré est toujours rafraîchi. Contrepartie acceptée : une
  // session révoquée reste valable jusqu'à l'expiration de son token.
  const { data } = await supabase.auth.getClaims()
  const isAuthenticated = data !== null

  const { pathname } = request.nextUrl

  if (!isAuthenticated && !isPublic(pathname)) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.search = ''
    if (pathname !== '/') {
      url.searchParams.set('next', pathname)
    }
    return NextResponse.redirect(url)
  }

  if (isAuthenticated && pathname === '/login') {
    const url = request.nextUrl.clone()
    url.pathname = '/'
    url.search = ''
    return NextResponse.redirect(url)
  }

  return response
}
