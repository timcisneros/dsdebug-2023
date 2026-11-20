import '../styles/globals.css';
import { ChakraProvider, defaultSystem } from '@chakra-ui/react';
import { Toaster } from '../src/components/ui/toaster';

function MyApp({ Component, pageProps }) {
    return (
        <ChakraProvider value={defaultSystem}>
            <Toaster />
            <Component {...pageProps} />
        </ChakraProvider>
    );
}

export default MyApp;
