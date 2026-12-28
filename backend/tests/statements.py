# ruff: noqa: E501
"""March 2026 of someone with a Bank of America account, a side business that is paid through
PayPal, and Cash App. The columns are the ones each provider really uses.

Worked out by hand:

    Income      2,400.00 pay + 500.00 and 220.00 of clients + 80.00 from Jordan  = 3,200.00
    Spending    BofA      1,200.00 rent + 86.40 groceries + 30.00 to Sam         = 1,316.40
                PayPal    11.99 Spotify + 45.00 Canva + 25.00 supplies
                          + 17.95 and 7.68 of fees                               =   107.62
                Cash App  20.00 to Riley                                         =    20.00
                                                                                 = 1,444.02
    Own money   300.00 PayPal to BofA, 150.00 Cash App to BofA

BofA also lists the three PayPal purchases that it paid: Spotify, with a matching deposit in
PayPal; Canva, without one; and the supplies under a name that says nothing. The last one is a
question for the user, and until they answer its 25.00 counts twice.
"""

BOFA = """\
Description,,Summary Amt.
Beginning balance as of 03/01/2026,,"2,000.00"
Total credits,,"2,850.00"
Total debits,,"-1,398.39"
Ending balance as of 03/31/2026,,"3,451.61"

Date,Description,Amount,Running Bal.
03/01/2026,Beginning balance as of 03/01/2026,,"2,000.00"
03/03/2026,"ACME CORP DES:PAYROLL ID:00123 INDN:ANA EXAMPLE CO ID:9111 PPD","2,400.00","4,400.00"
03/04/2026,"OAKWOOD APARTMENTS DES:RENT ID:88 INDN:ANA EXAMPLE CO ID:77 PPD","-1,200.00","3,200.00"
03/06/2026,"TRADER JOE'S #552 03/05 PURCHASE SEATTLE WA","-86.40","3,113.60"
03/10/2026,"PAYPAL DES:INST XFER ID:SPOTIFY INDN:ANA EXAMPLE CO ID:PAYPALSI77 WEB","-11.99","3,101.61"
03/12/2026,"PAYPAL DES:TRANSFER ID:1034 INDN:ANA EXAMPLE CO ID:PAYPALSD11 PPD","300.00","3,401.61"
03/16/2026,"CASH APP DES:CASH OUT ID:T2 INDN:ANA EXAMPLE CO ID:98 PPD","150.00","3,551.61"
03/18/2026,"PAYPAL DES:INST XFER ID:CANVA INDN:ANA EXAMPLE CO ID:PAYPALSI77 WEB","-45.00","3,506.61"
03/20/2026,"Zelle payment to SAM LEE for ""dinner""; Conf# a1b2","-30.00","3,476.61"
03/23/2026,"PAYPAL DES:INST XFER ID:MKTPL 4029 INDN:ANA EXAMPLE CO ID:PAYPALSI77 WEB","-25.00","3,451.61"
"""

_PAYPAL_HEADER = (
    '"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net",'
    '"Transaction ID","Balance","Balance Impact"\n'
)
PAYPAL = (
    "\ufeff"
    + _PAYPAL_HEADER
    + """\
"03/05/2026","09:00:00","PST","Birch Studio","Website Payment","Completed","USD","500.00","-17.95","482.05","P1","482.05","Credit"
"03/09/2026","08:00:00","PST","","Bank Deposit to PP Account","Completed","USD","11.99","0.00","11.99","P2","494.04","Credit"
"03/09/2026","08:00:00","PST","Spotify","Express Checkout Payment","Completed","USD","-11.99","0.00","-11.99","P3","482.05","Debit"
"03/11/2026","10:00:00","PST","","General Withdrawal","Completed","USD","-300.00","0.00","-300.00","P4","182.05","Debit"
"03/17/2026","11:00:00","PST","Canva","PreApproved Payment Bill User Payment","Completed","USD","-45.00","0.00","-45.00","P5","182.05","Debit"
"03/19/2026","11:30:00","PST","Nobody","Website Payment","Denied","USD","90.00","0.00","90.00","P6","182.05","Credit"
"03/21/2026","12:00:00","PST","Supply Mill","Express Checkout Payment","Completed","USD","-25.00","0.00","-25.00","P7","182.05","Debit"
"03/24/2026","13:00:00","PST","Harbor Cafe","Website Payment","Completed","USD","220.00","-7.68","212.32","P8","394.37","Credit"
"""
)

CASH_APP = """\
Transaction ID,Date,Transaction Type,Currency,Amount,Fee,Net Amount,Asset Type,Asset Price,Asset Amount,Status,Notes,Name of sender/receiver,Account
c1,2026-03-07 12:00:00 EST,Received P2P,USD,$80.00,$0,$80.00,,,,PAYMENT DEPOSITED,tutoring,Jordan Fox,Your Cash
c2,2026-03-10 12:00:00 EST,Sent P2P,USD,-$20.00,$0,-$20.00,,,,PAYMENT SENT,pizza,Riley Park,Your Cash
c3,2026-03-14 12:00:00 EST,Cash out,USD,-$150.00,$0,-$150.00,,,,TRANSFER SENT,,,Bank of America 4821
c4,2026-03-15 12:00:00 EST,Sent P2P,USD,-$5.00,$0,-$5.00,,,,PAYMENT FAILED,,Riley Park,Your Cash
"""
