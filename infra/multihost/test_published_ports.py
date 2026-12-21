import unittest
from published_ports import published_port
class PublishedPortTests(unittest.TestCase):
    def test_override_is_node_specific(self):
        config={'NODE':'a','PAYMENT_PORT_C':'24004'}
        self.assertEqual(published_port(config,'a','payment'),14004)
        self.assertEqual(published_port(config,'b','payment'),14004)
        self.assertEqual(published_port(config,'c','payment'),24004)
        self.assertEqual(published_port(config,'c','booking'),14003)
    def test_local_persisted_port_is_supported(self):
        self.assertEqual(published_port({'NODE':'c','PAYMENT_HOST_PORT':'24004'},'c','payment'),24004)
    def test_invalid_override_is_rejected(self):
        for value in ['0','65536','not-a-port']:
            with self.assertRaises(ValueError):published_port({'PAYMENT_PORT_C':value},'c','payment')
if __name__=='__main__':unittest.main()
